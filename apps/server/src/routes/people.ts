import { schema } from "@whispr/database"
import {
  OFFICIAL_USERNAME,
  idParams,
  lookupQuery,
  reportBody,
  type Contact,
  type OfficialInbox,
} from "@whispr/protocol"
import { and, eq, isNull, or } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { approved } from "../auth.ts"
import type { Context } from "../context.ts"
import { HttpError, notFound } from "../errors.ts"
import { blockedEitherWay, contactOf, privacyOf, publicUser } from "../people.ts"

const { blocks, contacts, officialMessages, reports, users } = schema

export function peopleRoutes(app: FastifyInstance, ctx: Context) {
  const { db, state, limiter } = ctx

  /** Exact match only. There is no prefix search to scrape. */
  app.get("/users/lookup", async (request) => {
    const { userId } = approved(request)
    limiter.hit("lookup", userId, 30, 60)
    limiter.hit("lookup-day", userId, 300, 86_400)
    const { username } = lookupQuery.parse(request.query)
    const missing = notFound("Nobody findable has that username")
    const [user] = await db.select().from(users).where(eq(users.username, username))
    if (!user || user.suspendedAt) throw missing
    const isContact = (await contactOf(db, userId, [user.id])).has(user.id)
    if (!isContact && !privacyOf(user).discoverable) throw missing
    if (await blockedEitherWay(db, userId, [user.id])) throw missing
    return publicUser(user, isContact)
  })

  app.get("/contacts", async (request): Promise<Contact[]> => {
    const { userId } = approved(request)
    const rows = await db
      .select({ user: users })
      .from(contacts)
      .innerJoin(users, eq(users.id, contacts.contactId))
      .where(eq(contacts.userId, userId))
      .orderBy(users.displayName)
    const ids = rows.map((row) => row.user.id)
    const mutual = await contactOf(db, userId, ids)
    const online = await state.online(ids)
    return rows.map(({ user }) => ({
      user: publicUser(user, mutual.has(user.id)),
      online: online.has(user.id) && mutual.has(user.id) && privacyOf(user).presence === "contacts",
    }))
  })

  app.delete("/contacts/:id", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    await db.delete(contacts).where(and(eq(contacts.userId, userId), eq(contacts.contactId, id)))
    // The other side loses sight of this person's presence.
    state.publish([userId, id], { t: "contacts" })
    return { ok: true }
  })

  /** There is no route to answer these. */
  app.get("/official", async (request): Promise<OfficialInbox> => {
    const { userId } = approved(request)
    const rows = await db
      .select()
      .from(officialMessages)
      .where(eq(officialMessages.userId, userId))
      .orderBy(officialMessages.at)
    if (rows.length === 0) return { from: null, messages: [] }
    const [sender] = await db.select().from(users).where(eq(users.username, OFFICIAL_USERNAME))
    return {
      from: sender?.verified && sender.staff ? publicUser(sender, true) : null,
      messages: rows.map(({ id, body, at, readAt }) => ({
        id,
        body,
        at: at.toISOString(),
        read: readAt !== null,
      })),
    }
  })

  app.post("/official/read", async (request) => {
    const { userId } = approved(request)
    await db
      .update(officialMessages)
      .set({ readAt: new Date() })
      .where(and(eq(officialMessages.userId, userId), isNull(officialMessages.readAt)))
    // Their other devices drop the count too.
    state.publish([userId], { t: "official" })
    return { ok: true }
  })

  app.get("/blocks", async (request) => {
    const { userId } = approved(request)
    const rows = await db
      .select({ user: users })
      .from(blocks)
      .innerJoin(users, eq(users.id, blocks.blockedId))
      .where(eq(blocks.userId, userId))
    return rows.map(({ user }) => publicUser(user, false))
  })

  app.put("/blocks/:id", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    if (id === userId) throw new HttpError(400, "bad_request", "You can't block yourself")
    const [target] = await db.select().from(users).where(eq(users.id, id))
    if (!target) throw notFound("That account is gone")
    await db.transaction(async (tx) => {
      await tx.insert(blocks).values({ userId, blockedId: id }).onConflictDoNothing()
      await tx
        .delete(contacts)
        .where(
          or(
            and(eq(contacts.userId, userId), eq(contacts.contactId, id)),
            and(eq(contacts.userId, id), eq(contacts.contactId, userId)),
          ),
        )
    })
    state.publish([userId, id], { t: "contacts" })
    return { ok: true }
  })

  app.delete("/blocks/:id", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    await db.delete(blocks).where(and(eq(blocks.userId, userId), eq(blocks.blockedId, id)))
    state.publish([userId], { t: "contacts" })
    return { ok: true }
  })

  app.post("/reports", async (request) => {
    const { userId } = approved(request)
    limiter.hit("report", userId, 10, 3600)
    const body = reportBody.parse(request.body)
    const [target] = await db.select().from(users).where(eq(users.id, body.userId))
    if (!target) throw notFound("That account is gone")
    await db.insert(reports).values({
      reporterId: userId,
      reportedId: body.userId,
      reason: body.reason,
      details: body.details,
      messages: body.messages,
    })
    return { ok: true }
  })
}
