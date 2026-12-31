import { schema } from "@whispr/database"
import { and, eq, gt, isNull } from "drizzle-orm"
import type { FastifyReply, FastifyRequest } from "fastify"
import type { Auth, Context } from "./context.ts"
import { HttpError, forbidden } from "./errors.ts"
import { newToken, sha256 } from "./secrets.ts"

const { devices, sessions, users } = schema
export const COOKIE = "__Host-whispr"
const SESSION_DAYS = 60
const sessionEnd = () => new Date(Date.now() + SESSION_DAYS * 86_400_000)
const cookieOptions = { path: "/", httpOnly: true, secure: true, sameSite: "strict" } as const

export async function startSession(
  db: Pick<Context["db"], "insert">,
  reply: FastifyReply,
  deviceId: string,
): Promise<void> {
  const token = newToken()
  await db
    .insert(sessions)
    .values({ tokenHash: sha256(token), deviceId, expiresAt: sessionEnd() })
  void reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400 })
}
export const clearSession = (reply: FastifyReply) => reply.clearCookie(COOKIE, cookieOptions)

export async function authenticate(ctx: Context, request: FastifyRequest): Promise<Auth | null> {
  const token = request.cookies[COOKIE]
  if (!token) return null
  const tokenHash = sha256(token)
  const [row] = await ctx.db
    .select({
      userId: users.id,
      username: users.username,
      role: users.role,
      suspendedAt: users.suspendedAt,
      deviceId: devices.id,
      approvedAt: devices.approvedAt,
      lastSeenDay: devices.lastSeenDay,
    })
    .from(sessions)
    .innerJoin(devices, eq(devices.id, sessions.deviceId))
    .innerJoin(users, eq(users.id, devices.userId))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        gt(sessions.expiresAt, new Date()),
        isNull(devices.revokedAt),
      ),
    )
  if (!row) return null
  if (row.suspendedAt) {
    throw new HttpError(403, "account_suspended", "This account is suspended")
  }
  // Activity is kept at day precision: enough to expire dead devices, useless as a timeline.
  const today = new Date().toISOString().slice(0, 10)
  if (row.lastSeenDay !== today) {
    await ctx.db.update(devices).set({ lastSeenDay: today }).where(eq(devices.id, row.deviceId))
    await ctx.db
      .update(sessions)
      .set({ expiresAt: sessionEnd() })
      .where(eq(sessions.tokenHash, tokenHash))
  }
  return {
    userId: row.userId,
    username: row.username,
    deviceId: row.deviceId,
    approved: row.approvedAt !== null,
    admin: row.role === "admin",
    tokenHash,
  }
}

export function signedIn(request: FastifyRequest): Auth {
  if (!request.auth) throw new HttpError(401, "unauthorized", "Sign in to continue")
  return request.auth
}
/** Anything that touches conversations needs a device the account owner has approved. */
export function approved(request: FastifyRequest): Auth {
  const auth = signedIn(request)
  if (!auth.approved) {
    throw new HttpError(403, "device_not_approved", "Approve this device from another one first")
  }
  return auth
}
export function administrator(request: FastifyRequest): Auth {
  const auth = approved(request)
  if (!auth.admin) throw forbidden()
  return auth
}
