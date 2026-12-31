import { schema } from "@whispr/database"
import { APP_ORIGIN, SESSION_HEADER } from "@whispr/protocol"
import { and, eq, gt, isNull } from "drizzle-orm"
import type { FastifyReply, FastifyRequest } from "fastify"
import type { Auth, Context } from "./context.ts"
import { HttpError, forbidden } from "./errors.ts"
import { newToken, sha256 } from "./secrets.ts"

const { devices, sessions, users } = schema
export const COOKIE = "__Host-whispr"
const SESSION_DAYS = 60
const sessionEnd = () => new Date(Date.now() + SESSION_DAYS * 86_400_000)
/** Our installed apps sign in with a token they keep themselves. Browsers only ever get the cookie. */
export const fromApp = (request: FastifyRequest) => request.headers.origin === APP_ORIGIN
const cookieOptions = { path: "/", httpOnly: true, secure: true, sameSite: "strict" } as const

export async function startSession(
  db: Pick<Context["db"], "insert">,
  reply: FastifyReply,
  deviceId: string,
): Promise<void> {
  const token = newToken()
  await db.insert(sessions).values({ tokenHash: sha256(token), deviceId, expiresAt: sessionEnd() })
  if (fromApp(reply.request)) return void reply.header(SESSION_HEADER, token)
  void reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400 })
}
export const clearSession = (reply: FastifyReply) => reply.clearCookie(COOKIE, cookieOptions)

export async function authenticate(ctx: Context, request: FastifyRequest): Promise<Auth | null> {
  // A socket can't send its own headers, so there the token comes second in its protocol list.
  const token = fromApp(request)
    ? (request.headers.authorization?.replace(/^Bearer /, "") ??
      request.headers["sec-websocket-protocol"]?.split(",")[1]?.trim())
    : request.cookies[COOKIE]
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
