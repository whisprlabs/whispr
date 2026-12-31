import { schema, type Transaction } from "@whispr/database"
import {
  addMembersBody,
  createConversationBody,
  idParams,
  limits,
  memberParams,
  updateConversationBody,
  updateMemberBody,
  type Role,
} from "@whispr/protocol"
import { and, asc, eq, inArray, ne } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { approved } from "../auth.ts"
import type { Context } from "../context.ts"
import { HttpError, forbidden, notFound } from "../errors.ts"
import { allows, blockedEitherWay, contactOf, privacyOf } from "../people.ts"
import { loadDetails, memberIds } from "../roster.ts"

const { contacts, conversations, members, users } = schema

/** Ownership passes to the longest-standing admin, then to any member. */
export async function leaveConversation(tx: Transaction, conversationId: string, userId: string) {
  const [left] = await tx
    .delete(members)
    .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId)))
    .returning()
  const [heir] = await tx
    .select()
    .from(members)
    .where(eq(members.conversationId, conversationId))
    .orderBy(asc(members.role), asc(members.userId))
    .limit(1)
  if (!heir) await tx.delete(conversations).where(eq(conversations.id, conversationId))
  else if (left?.role === "owner") {
    await tx
      .update(members)
      .set({ role: "owner" })
      .where(and(eq(members.conversationId, conversationId), eq(members.userId, heir.userId)))
  }
}

export function conversationRoutes(app: FastifyInstance, ctx: Context) {
  const { db, state, limiter } = ctx

  async function membership(conversationId: string, userId: string) {
    const [row] = await db
      .select({ role: members.role, state: members.state, kind: conversations.kind })
      .from(members)
      .innerJoin(conversations, eq(conversations.id, members.conversationId))
      .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId)))
    if (!row) throw notFound("Conversation not found")
    return row
  }
  async function groupAdmin(conversationId: string, userId: string): Promise<Role> {
    const { role, kind } = await membership(conversationId, userId)
    if (kind !== "group") throw forbidden("Only groups have administrators")
    if (role === "member") throw forbidden("Only group admins can do that")
    return role
  }
  async function announce(conversationId: string, also: string[] = []) {
    const people = await memberIds(db, conversationId)
    state.publish([...people, ...also], { t: "conversation", conversationId })
  }
  async function end(conversationId: string) {
    const people = await memberIds(db, conversationId)
    await db.delete(conversations).where(eq(conversations.id, conversationId))
    state.publish(people, { t: "conversation", conversationId })
  }
  const detail = async (userId: string, id: string) => {
    const [found] = await loadDetails(db, userId, id)
    if (!found) throw notFound("Conversation not found")
    return found
  }

  /** The same answer for "blocked you", "contacts only" and "no such person". */
  async function requireInvitable(userId: string, targets: string[]) {
    const refusal = new HttpError(
      403,
      "not_accepting_messages",
      "One or more of these people can't be added to groups by you",
    )
    const people = await db.select().from(users).where(inArray(users.id, targets))
    if (people.length !== new Set(targets).size) throw refusal
    if (await blockedEitherWay(db, userId, targets)) throw refusal
    const known = await contactOf(db, userId, targets)
    for (const person of people) {
      if (!allows(privacyOf(person).groupInvites, known.has(person.id))) throw refusal
    }
  }

  app.get("/conversations", (request) => loadDetails(db, approved(request).userId))

  app.get("/conversations/:id", (request) =>
    detail(approved(request).userId, idParams.parse(request.params).id),
  )

  app.post("/conversations", async (request) => {
    const { userId } = approved(request)
    const body = createConversationBody.parse(request.body)
    limiter.hit("create", userId, 40, 3600)

    if (body.kind === "group") {
      const others = [...new Set(body.userIds)].filter((id) => id !== userId)
      if (others.length === 0) throw new HttpError(400, "bad_request", "Add at least one person")
      await requireInvitable(userId, others)
      const id = await db.transaction(async (tx) => {
        const [created] = await tx.insert(conversations).values({ kind: "group" }).returning()
        await tx.insert(members).values([
          { conversationId: created!.id, userId, role: "owner", state: "active" },
          ...others.map((other) => ({
            conversationId: created!.id,
            userId: other,
            role: "member" as const,
            state: "active" as const,
          })),
        ])
        return created!.id
      })
      await announce(id)
      return detail(userId, id)
    }

    const targetId = body.kind === "dm" ? body.userId : userId
    if (body.kind === "dm" && targetId === userId) {
      throw new HttpError(400, "bad_request", "Use Saved messages to write to yourself")
    }
    const pairKey = body.kind === "self" ? `self:${userId}` : [userId, targetId].sort().join(":")
    const [existing] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.pairKey, pairKey))
    if (existing) return detail(userId, existing.id)

    let accepted = true
    if (body.kind === "dm") {
      const refusal = new HttpError(
        403,
        "not_accepting_messages",
        "This person isn't accepting messages from you",
      )
      const [target] = await db.select().from(users).where(eq(users.id, targetId))
      if (!target || (await blockedEitherWay(db, userId, [targetId]))) throw refusal
      const known = (await contactOf(db, userId, [targetId])).has(targetId)
      if (!allows(privacyOf(target).messages, known)) throw refusal
      accepted = known
    }
    const id = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(conversations)
        .values({ kind: body.kind, pairKey })
        .onConflictDoNothing()
        .returning()
      if (!created) return null
      const rows: (typeof members.$inferInsert)[] = [
        { conversationId: created.id, userId, role: "member", state: "active" },
      ]
      if (body.kind === "dm") {
        rows.push({
          conversationId: created.id,
          userId: targetId,
          role: "member",
          state: accepted ? "active" : "request",
        })
      }
      await tx.insert(members).values(rows)
      return created.id
    })
    if (id === null) {
      const [winner] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.pairKey, pairKey))
      return detail(userId, winner!.id)
    }
    await announce(id)
    return detail(userId, id)
  })

  app.patch("/conversations/:id", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    const body = updateConversationBody.parse(request.body)
    await groupAdmin(id, userId)
    await db.update(conversations).set(body).where(eq(conversations.id, id))
    await announce(id)
    return detail(userId, id)
  })

  app.post("/conversations/:id/members", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    const { userIds } = addMembersBody.parse(request.body)
    await groupAdmin(id, userId)
    await requireInvitable(userId, userIds)
    await db.transaction(async (tx) => {
      await tx.select().from(conversations).where(eq(conversations.id, id)).for("update")
      const total = new Set([...(await memberIds(tx, id)), ...userIds])
      if (total.size > limits.groupMembers) {
        throw new HttpError(400, "bad_request", `Groups hold up to ${limits.groupMembers} people`)
      }
      await tx
        .insert(members)
        .values(
          userIds.map((other) => ({
            conversationId: id,
            userId: other,
            role: "member" as const,
            state: "active" as const,
          })),
        )
        .onConflictDoNothing()
    })
    await announce(id)
    return detail(userId, id)
  })

  app.patch("/conversations/:id/members/:userId", async (request) => {
    const auth = approved(request)
    const { id, userId } = memberParams.parse(request.params)
    const { role } = updateMemberBody.parse(request.body)
    if ((await groupAdmin(id, auth.userId)) !== "owner") {
      throw forbidden("Only the owner can change roles")
    }
    const changed = await db
      .update(members)
      .set({ role })
      .where(
        and(eq(members.conversationId, id), eq(members.userId, userId), ne(members.role, "owner")),
      )
      .returning()
    if (changed.length === 0) throw notFound("That person isn't in the group")
    await announce(id)
    return detail(auth.userId, id)
  })

  app.delete("/conversations/:id/members/:userId", async (request) => {
    const auth = approved(request)
    const { id, userId } = memberParams.parse(request.params)
    if (userId === auth.userId) {
      const { kind } = await membership(id, userId)
      if (kind === "self") throw forbidden("Saved messages can't be left")
      if (kind === "dm") {
        await end(id)
        return { ok: true }
      }
    } else {
      const mine = await groupAdmin(id, auth.userId)
      const target = await membership(id, userId)
      if (target.role === "owner" || (mine === "admin" && target.role === "admin")) {
        throw forbidden("You can't remove this person")
      }
    }
    await db.transaction((tx) => leaveConversation(tx, id, userId))
    await announce(id, [userId])
    return { ok: true }
  })

  app.post("/conversations/:id/accept", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    await membership(id, userId)
    const others = (await memberIds(db, id)).filter((other) => other !== userId)
    await db.transaction(async (tx) => {
      const accepted = await tx
        .update(members)
        .set({ state: "active" })
        .where(
          and(
            eq(members.conversationId, id),
            eq(members.userId, userId),
            eq(members.state, "request"),
          ),
        )
        .returning()
      if (accepted.length === 0) return
      await tx
        .insert(contacts)
        .values(
          others.flatMap((other) => [
            { userId, contactId: other },
            { userId: other, contactId: userId },
          ]),
        )
        .onConflictDoNothing()
    })
    await announce(id)
    state.publish([userId, ...others], { t: "contacts" })
    return detail(userId, id)
  })

  app.post("/conversations/:id/decline", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    if ((await membership(id, userId)).state !== "request") {
      throw forbidden("Only a message request can be declined")
    }
    await end(id)
    return { ok: true }
  })
}
