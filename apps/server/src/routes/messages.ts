import { schema, type Transaction } from "@whispr/database"
import {
  claimBody,
  commitBody,
  idParams,
  limits,
  messagesQuery,
  readBody,
  sendBody,
  type ClaimedKeyPackage,
  type MessagePage,
  type SendResult,
  type WelcomeEnvelope,
  type WireMessage,
} from "@whispr/protocol"
import { and, asc, count, eq, gt, inArray, lt, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { approved } from "../auth.ts"
import type { Auth, Context } from "../context.ts"
import { acknowledge } from "../delivery.ts"
import { HttpError, forbidden, isUniqueViolation, notFound } from "../errors.ts"
import { blockedEitherWay, privacyOf } from "../people.ts"
import { expectedDevices, hasOutsiders, memberIds } from "../roster.ts"

const { conversationDevices, conversations, keyPackages, members, messages, users, welcomes } =
  schema
type MessageRow = typeof messages.$inferSelect

const toWire = (row: MessageRow): WireMessage => ({
  seq: row.seq,
  kind: row.kind,
  senderId: row.senderId,
  senderDeviceId: row.senderDeviceId,
  clientId: row.clientId,
  generation: row.generation,
  epoch: row.epoch,
  ciphertext: row.ciphertext,
  at: row.at.toISOString(),
})
const epochConflict = () =>
  new HttpError(409, "epoch_conflict", "The group changed. Sync and try again.")

export function messageRoutes(app: FastifyInstance, ctx: Context) {
  const { db, state, limiter } = ctx

  async function requireMember(conversationId: string, userId: string) {
    const [row] = await db
      .select({ role: members.role, state: members.state, conversation: conversations })
      .from(members)
      .innerJoin(conversations, eq(conversations.id, members.conversationId))
      .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId)))
    if (!row) throw notFound("Conversation not found")
    return row
  }

  /** Taking the row lock here is what gives a conversation one agreed order. */
  async function lockConversation(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .for("update")
    if (!row) throw notFound("Conversation not found")
    return row
  }

  const alreadyStored = async (tx: Transaction, auth: Auth, clientId: string) => {
    const [row] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.senderDeviceId, auth.deviceId), eq(messages.clientId, clientId)))
    return row
  }

  app.post("/conversations/:id/messages", async (request): Promise<SendResult> => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    const body = sendBody.parse(request.body)
    limiter.hit("send", auth.userId, 240, 60)
    await ctx.blobs.requireSpace()
    const { role, state: memberState, conversation } = await requireMember(id, auth.userId)
    if (conversation.announceOnly && role === "member") {
      throw forbidden("Only admins can post in this group")
    }
    if (memberState === "request") throw forbidden("Accept the request before replying")
    const people = await memberIds(db, id)
    const others = people.filter((other) => other !== auth.userId)
    if (conversation.kind === "dm" && (await blockedEitherWay(db, auth.userId, others))) {
      throw new HttpError(403, "not_accepting_messages", "This person isn't accepting messages")
    }

    const { row, fresh } = await db
      .transaction(async (tx) => {
        const current = await lockConversation(tx, id)
        const duplicate = await alreadyStored(tx, auth, body.clientId)
        if (duplicate) return { row: duplicate, fresh: false }
        if (current.generation !== body.generation || current.epoch !== body.epoch) {
          throw epochConflict()
        }
        const [device] = await tx
          .select()
          .from(conversationDevices)
          .where(
            and(
              eq(conversationDevices.conversationId, id),
              eq(conversationDevices.deviceId, auth.deviceId),
              eq(conversationDevices.stale, false),
            ),
          )
        if (!device) throw epochConflict()
        if (await hasOutsiders(tx, id)) {
          throw new HttpError(409, "roster_changed", "Someone left. Update the group keys first.")
        }
        if (current.kind === "dm") await enforceRequestLimit(tx, id, auth.userId)
        const seq = current.lastSeq + 1
        await tx.update(conversations).set({ lastSeq: seq }).where(eq(conversations.id, id))
        const [stored] = await tx
          .insert(messages)
          .values({
            conversationId: id,
            seq,
            kind: "app",
            senderId: auth.userId,
            senderDeviceId: auth.deviceId,
            clientId: body.clientId,
            generation: body.generation,
            epoch: body.epoch,
            ciphertext: body.ciphertext,
          })
          .returning()
        return { row: stored!, fresh: true }
      })
      .catch((error: unknown) => {
        // The same client id was already used in another conversation.
        if (isUniqueViolation(error)) throw new HttpError(409, "conflict", "Duplicate message id")
        throw error
      })
    if (row.conversationId !== id) throw new HttpError(409, "conflict", "Duplicate message id")
    if (fresh) state.publish(people, { t: "message", conversationId: id, message: toWire(row) })
    return { seq: row.seq, at: row.at.toISOString() }
  })

  async function enforceRequestLimit(tx: Transaction, id: string, userId: string) {
    const pending = await tx
      .select()
      .from(members)
      .where(and(eq(members.conversationId, id), eq(members.state, "request")))
    if (pending.length === 0) return
    const [sent] = await tx
      .select({ n: count() })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, id),
          eq(messages.senderId, userId),
          eq(messages.kind, "app"),
        ),
      )
    if (sent!.n >= limits.requestMessages) {
      throw new HttpError(
        403,
        "request_limit",
        "Wait for them to accept your request before sending more",
      )
    }
  }

  app.post("/conversations/:id/commits", async (request): Promise<SendResult> => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    const body = commitBody.parse(request.body)
    limiter.hit("commit", auth.userId, 120, 60)
    await ctx.blobs.requireSpace()
    await requireMember(id, auth.userId)
    if (body.added.length > 0 !== (body.welcome !== null)) {
      throw new HttpError(400, "bad_request", "Added devices need a Welcome")
    }
    if (new Set([...body.added, ...body.removed]).has(auth.deviceId)) {
      throw new HttpError(400, "bad_request", "A device can't add or remove itself")
    }

    const { row, fresh } = await db.transaction(async (tx) => {
      const current = await lockConversation(tx, id)
      const duplicate = await alreadyStored(tx, auth, body.clientId)
      if (duplicate) return { row: duplicate, fresh: false }

      const roster = (await expectedDevices(tx, [id])).get(id)!
      const live = new Set(roster.filter((device) => device.live).map((device) => device.id))
      const expected = new Set(roster.map((device) => device.id))
      if (body.found) {
        // A fresh group may only replace one that nobody can use any more.
        if (live.size > 0 || body.epoch !== 0 || body.generation !== current.generation + 1) {
          throw epochConflict()
        }
        await tx.delete(conversationDevices).where(eq(conversationDevices.conversationId, id))
        await tx.delete(welcomes).where(eq(welcomes.conversationId, id))
      } else if (
        !live.has(auth.deviceId) ||
        body.generation !== current.generation ||
        body.epoch !== current.epoch
      ) {
        throw epochConflict()
      }
      if (body.added.some((device) => !expected.has(device) || live.has(device))) {
        throw new HttpError(409, "roster_changed", "The device list changed. Try again.")
      }
      if (body.removed.some((device) => live.has(device))) {
        throw forbidden("That device belongs in this conversation")
      }

      const seq = current.lastSeq + 1
      await tx
        .update(conversations)
        .set({ lastSeq: seq, epoch: body.epoch + 1, generation: body.generation })
        .where(eq(conversations.id, id))
      const [stored] = await tx
        .insert(messages)
        .values({
          conversationId: id,
          seq,
          kind: "commit",
          senderId: auth.userId,
          senderDeviceId: auth.deviceId,
          clientId: body.clientId,
          generation: body.generation,
          epoch: body.epoch,
          ciphertext: body.commit,
        })
        .returning()
      const gone = [...body.removed, ...body.added]
      if (gone.length > 0) {
        await tx
          .delete(conversationDevices)
          .where(
            and(
              eq(conversationDevices.conversationId, id),
              inArray(conversationDevices.deviceId, gone),
            ),
          )
      }
      const joining = body.found ? [...body.added, auth.deviceId] : body.added
      if (joining.length > 0) {
        await tx.insert(conversationDevices).values(
          joining.map((deviceId) => ({
            conversationId: id,
            deviceId,
            joinedSeq: seq,
            deliveredSeq: seq,
          })),
        )
      }
      if (body.welcome !== null) {
        const welcome = body.welcome
        await tx
          .delete(welcomes)
          .where(and(eq(welcomes.conversationId, id), inArray(welcomes.deviceId, body.added)))
        await tx.insert(welcomes).values(
          body.added.map((deviceId) => ({
            conversationId: id,
            deviceId,
            generation: body.generation,
            seq,
            welcome,
          })),
        )
      }
      return { row: stored!, fresh: true }
    })
    if (row.conversationId !== id) throw new HttpError(409, "conflict", "Duplicate message id")
    if (fresh) {
      const people = await memberIds(db, id)
      // Welcomes first: a new device needs its keys before it can read what follows.
      if (body.added.length > 0) state.publish(people, { t: "welcome", conversationId: id })
      state.publish(people, { t: "message", conversationId: id, message: toWire(row) })
    }
    return { seq: row.seq, at: row.at.toISOString() }
  })

  app.get("/conversations/:id/messages", async (request): Promise<MessagePage> => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    const query = messagesQuery.parse(request.query)
    const { conversation } = await requireMember(id, auth.userId)
    const [device] = await db
      .select()
      .from(conversationDevices)
      .where(
        and(
          eq(conversationDevices.conversationId, id),
          eq(conversationDevices.deviceId, auth.deviceId),
        ),
      )
    if (!device) return { messages: [], lastSeq: conversation.lastSeq }
    await acknowledge(ctx, auth, id, query.after)
    const rows = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, id),
          gt(messages.seq, Math.max(query.after, device.joinedSeq)),
        ),
      )
      .orderBy(asc(messages.seq))
      .limit(query.limit)
    return { messages: rows.map(toWire), lastSeq: conversation.lastSeq }
  })

  app.post("/conversations/:id/claim", async (request): Promise<ClaimedKeyPackage[]> => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    const { deviceIds } = claimBody.parse(request.body)
    limiter.hit("claim", auth.userId, 120, 60)
    await requireMember(id, auth.userId)
    const roster = (await expectedDevices(db, [id])).get(id)!
    const wanted = roster.filter((device) => !device.live && deviceIds.includes(device.id))
    return db.transaction(async (tx) => {
      const claimed: ClaimedKeyPackage[] = []
      for (const { id: deviceId } of wanted) {
        const oneTime = tx
          .select({ id: keyPackages.id })
          .from(keyPackages)
          .where(and(eq(keyPackages.deviceId, deviceId), eq(keyPackages.lastResort, false)))
          .limit(1)
          .for("update", { skipLocked: true })
        const [taken] = await tx
          .delete(keyPackages)
          .where(inArray(keyPackages.id, oneTime))
          .returning()
        const [reusable] = taken
          ? [taken]
          : await tx
              .select()
              .from(keyPackages)
              .where(and(eq(keyPackages.deviceId, deviceId), eq(keyPackages.lastResort, true)))
        if (reusable) claimed.push({ deviceId, keyPackage: reusable.data })
      }
      return claimed
    })
  })

  app.post("/conversations/:id/rejoin", async (request) => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    limiter.hit("rejoin", auth.deviceId, 60, 3600)
    await requireMember(id, auth.userId)
    await db
      .update(conversationDevices)
      .set({ stale: true })
      .where(
        and(
          eq(conversationDevices.conversationId, id),
          eq(conversationDevices.deviceId, auth.deviceId),
        ),
      )
    state.publish(await memberIds(db, id), { t: "conversation", conversationId: id })
    return { ok: true }
  })

  app.post("/conversations/:id/read", async (request) => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    const { seq } = readBody.parse(request.body)
    const { state: memberState } = await requireMember(id, auth.userId)
    const [updated] = await db
      .update(members)
      .set({
        readSeq: sql`least(${seq}, (select ${conversations.lastSeq} from ${conversations} where ${conversations.id} = ${id}))`,
      })
      .where(
        and(
          eq(members.conversationId, id),
          eq(members.userId, auth.userId),
          lt(members.readSeq, seq),
        ),
      )
      .returning()
    if (!updated) return { ok: true }
    const event = {
      t: "receipt",
      conversationId: id,
      userId: auth.userId,
      readSeq: updated.readSeq,
    } as const
    state.publish([auth.userId], event)
    if (memberState === "active") {
      const people = await db
        .select({ id: users.id, privacy: users.privacy })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(eq(members.conversationId, id))
      const shares = people.filter((person) => privacyOf(person).readReceipts)
      if (shares.some((person) => person.id === auth.userId)) {
        state.publish(
          shares.map((person) => person.id).filter((other) => other !== auth.userId),
          event,
        )
      }
    }
    return { ok: true }
  })

  app.get("/welcomes", async (request): Promise<WelcomeEnvelope[]> => {
    const auth = approved(request)
    const rows = await db
      .select()
      .from(welcomes)
      .where(eq(welcomes.deviceId, auth.deviceId))
      .orderBy(asc(welcomes.at))
    return rows.map(({ id, conversationId, generation, seq, welcome }) => ({
      id,
      conversationId,
      generation,
      seq,
      welcome,
    }))
  })

  app.delete("/welcomes/:id", async (request) => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    await db.delete(welcomes).where(and(eq(welcomes.id, id), eq(welcomes.deviceId, auth.deviceId)))
    return { ok: true }
  })
}
