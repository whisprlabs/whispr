import { schema } from "@whispr/database"
import {
  OFFICIAL_USERNAME,
  idParams,
  moderateBody,
  passwordConfirmBody,
  resolveReportBody,
  suspendBody,
  type AccountView,
  type AdminOverview,
  type AuditEntry,
  type ReportView,
} from "@whispr/protocol"
import { and, count, desc, eq, inArray, isNotNull, isNull, like, sum } from "drizzle-orm"
import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import { administrator } from "../auth.ts"
import type { Context } from "../context.ts"
import { HttpError, forbidden, notFound } from "../errors.ts"
import { announce, publicUser } from "../people.ts"
import { verifyPassword } from "../secrets.ts"

const { auditLog, blobs, devices, messages, officialMessages, reports, sessions, users } = schema

export function adminRoutes(app: FastifyInstance, ctx: Context) {
  const { db, state, limiter } = ctx

  /** Sensitive actions need the password again, so a stolen session is not enough. */
  async function confirmed(request: FastifyRequest) {
    const auth = administrator(request)
    limiter.hit("confirm", auth.userId, 30, 900)
    const { password } = passwordConfirmBody.parse(request.body)
    const [user] = await db.select().from(users).where(eq(users.id, auth.userId))
    if (!(await verifyPassword(password, user?.passwordHash))) {
      throw forbidden("That password is wrong")
    }
    return auth
  }
  const audit = (admin: string, action: string, target: string, note: string) =>
    db.insert(auditLog).values({ admin, action, target, note })

  async function setSuspended(userId: string, suspended: boolean) {
    const [user] = await db.select().from(users).where(eq(users.id, userId))
    if (!user) throw notFound("That account is gone")
    if (user.role === "admin") throw forbidden("Admins can't be suspended here")
    await db
      .update(users)
      .set({ suspendedAt: suspended ? new Date() : null })
      .where(eq(users.id, userId))
    if (suspended) {
      const owned = await db
        .select({ id: devices.id })
        .from(devices)
        .where(eq(devices.userId, userId))
      const ids = owned.map((row) => row.id)
      if (ids.length > 0) await db.delete(sessions).where(inArray(sessions.deviceId, ids))
      for (const deviceId of ids) state.publish([userId], { t: "revoked", deviceId })
    }
    return user
  }

  app.get("/admin/overview", async (request): Promise<AdminOverview> => {
    administrator(request)
    const [[total], [suspended], [open], [pending], [stored]] = await Promise.all([
      db.select({ n: count() }).from(users),
      db.select({ n: count() }).from(users).where(isNotNull(users.suspendedAt)),
      db.select({ n: count() }).from(reports).where(isNull(reports.resolvedAt)),
      db.select({ n: count() }).from(messages),
      db.select({ n: sum(blobs.size).mapWith(Number) }).from(blobs),
    ])
    return {
      users: total!.n,
      suspended: suspended!.n,
      openReports: open!.n,
      pendingMessages: pending!.n,
      storedBytes: stored?.n ?? 0,
      connections: ctx.connections(),
      uptimeSeconds: Math.round((Date.now() - ctx.startedAt) / 1000),
    }
  })

  app.get("/admin/reports", async (request): Promise<ReportView[]> => {
    administrator(request)
    const rows = await db.select().from(reports).orderBy(desc(reports.createdAt)).limit(100)
    const ids = rows.flatMap((row) => [row.reporterId, row.reportedId]).filter((id) => id !== null)
    const people = ids.length ? await db.select().from(users).where(inArray(users.id, ids)) : []
    const find = (id: string | null) => {
      const user = people.find((person) => person.id === id)
      return user ? publicUser(user, false) : null
    }
    return rows.map((row) => ({
      id: row.id,
      reporter: find(row.reporterId),
      reported: find(row.reportedId),
      reason: row.reason,
      details: row.details,
      messages: row.messages as ReportView["messages"],
      createdAt: row.createdAt.toISOString(),
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      resolution: row.resolution,
    }))
  })

  app.post("/admin/reports/:id/resolve", async (request) => {
    const auth = await confirmed(request)
    const { id } = idParams.parse(request.params)
    const { action, note } = resolveReportBody.parse(request.body)
    const [report] = await db.select().from(reports).where(eq(reports.id, id))
    if (!report) throw notFound("Report not found")
    if (report.resolvedAt) throw new HttpError(409, "conflict", "Already resolved")
    if (action === "suspend" && report.reportedId) await setSuspended(report.reportedId, true)
    await db
      .update(reports)
      .set({ resolvedAt: new Date(), resolution: action })
      .where(eq(reports.id, id))
    await audit(auth.username, `report.${action}`, id, note)
    return { ok: true }
  })

  app.get("/admin/users", async (request) => {
    administrator(request)
    const { q } = z
      .object({
        q: z
          .string()
          .regex(/^[a-z0-9_]{0,24}$/)
          .default(""),
      })
      .parse(request.query)
    const rows = await db
      .select()
      .from(users)
      .where(q ? like(users.username, `${q.replaceAll("_", "\\_")}%`) : undefined)
      .orderBy(users.username)
      .limit(50)
    return rows.map((user) => ({
      ...publicUser(user, false),
      suspended: user.suspendedAt !== null,
      role: user.role,
      createdDay: user.createdDay,
    }))
  })

  app.post("/admin/users/:id/suspend", async (request) => {
    const auth = await confirmed(request)
    const { id } = idParams.parse(request.params)
    const { suspended, reason } = suspendBody.parse(request.body)
    const user = await setSuspended(id, suspended)
    await audit(auth.username, suspended ? "user.suspend" : "user.restore", user.username, reason)
    return { ok: true }
  })

  const findUser = async (id: string) => {
    const [user] = await db.select().from(users).where(eq(users.id, id))
    if (!user) throw notFound("That account is gone")
    return user
  }

  app.get("/admin/users/:id", async (request): Promise<AccountView> => {
    administrator(request)
    const { id } = idParams.parse(request.params)
    const user = await findUser(id)
    const [[owned], [stored], [reported], [sent]] = await Promise.all([
      db
        .select({ n: count() })
        .from(devices)
        .where(and(eq(devices.userId, id), isNull(devices.revokedAt))),
      db
        .select({ n: sum(blobs.size).mapWith(Number) })
        .from(blobs)
        .where(eq(blobs.ownerId, id)),
      db.select({ n: count() }).from(reports).where(eq(reports.reportedId, id)),
      db.select({ n: count() }).from(officialMessages).where(eq(officialMessages.userId, id)),
    ])
    return {
      // The whole profile, even when it is hidden from people: this is where abuse is handled.
      user: publicUser(user, true),
      role: user.role,
      suspended: user.suspendedAt !== null,
      createdDay: user.createdDay,
      devices: owned!.n,
      storedBytes: stored?.n ?? 0,
      reports: reported!.n,
      officialMessages: sent!.n,
    }
  })

  app.post("/admin/users/:id/moderate", async (request) => {
    administrator(request)
    const { id } = idParams.parse(request.params)
    const body = moderateBody.parse(request.body)
    const auth = await confirmed(request)
    const user = await findUser(id)
    const log = (action: string) => audit(auth.username, action, user.username, body.reason)

    if (body.action === "message") {
      const [sender] = await db.select().from(users).where(eq(users.username, OFFICIAL_USERNAME))
      if (!sender?.verified || !sender.staff) {
        throw new HttpError(
          409,
          "conflict",
          `Create @${OFFICIAL_USERNAME} and give it both badges first`,
        )
      }
      await db.insert(officialMessages).values({ userId: id, body: body.body })
      await log("user.message")
      state.publish([id], { t: "official" })
      return { ok: true }
    }
    if (body.action === "badges") {
      const { verified, staff } = body
      await db.update(users).set({ verified, staff }).where(eq(users.id, id))
      const given = [verified && "verified", staff && "staff"].filter(Boolean).join("+") || "none"
      await log(`user.badges.${given}`)
    } else {
      if (user.role === "admin") throw forbidden("Admins can't be reset here")
      const blank = {
        displayName: { displayName: user.username },
        avatar: { avatarId: null },
        description: { bio: "", statusText: "", pronouns: "" },
      }[body.field]
      await db.update(users).set(blank).where(eq(users.id, id))
      await log(`user.reset.${body.field}`)
    }
    await announce(ctx, id)
    return { ok: true }
  })

  app.get("/admin/audit", async (request): Promise<AuditEntry[]> => {
    administrator(request)
    const rows = await db.select().from(auditLog).orderBy(desc(auditLog.at)).limit(200)
    return rows.map((row) => ({ ...row, at: row.at.toISOString() }))
  })
}
