import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server"
import { schema } from "@whispr/database"
import { limits, type NewPasskey, type UsedPasskey } from "@whispr/protocol"
import { and, eq, gt, isNull } from "drizzle-orm"
import type { FastifyRequest } from "fastify"
import { fromApp } from "./auth.ts"
import type { Auth, Context } from "./context.ts"
import { HttpError, isUniqueViolation } from "./errors.ts"

const { passkeyChallenges, passkeys, users } = schema
const TIMEOUT = 5 * 60_000

/**
 * A passkey belongs to one web address, so it counts only for the one the request came from.
 * Browsers let mail.example.org use the ones of example.org, so those two share theirs.
 */
function siteOf({ config }: Context, request: FastifyRequest) {
  const { origin } = request.headers
  if (!origin || fromApp(request)) {
    throw new HttpError(400, "bad_request", "Passkeys only work in a browser")
  }
  const { hostname } = new URL(origin)
  const main = new URL(config.ORIGIN).hostname
  const shared = origin === config.MAIL_ORIGIN && hostname.endsWith(`.${main}`)
  return { origin, site: shared ? main : hostname }
}

async function remember({ db }: Context, challenge: string, userId: string | null) {
  await db
    .insert(passkeyChallenges)
    .values({ challenge, userId, expiresAt: new Date(Date.now() + TIMEOUT) })
}
/** Good for one try, and only for what it was made for: one account's setup, or signing in. */
const spend =
  ({ db }: Context, userId: string | null) =>
  async (challenge: string) => {
    const spent = await db
      .delete(passkeyChallenges)
      .where(
        and(
          eq(passkeyChallenges.challenge, challenge),
          userId ? eq(passkeyChallenges.userId, userId) : isNull(passkeyChallenges.userId),
          gt(passkeyChallenges.expiresAt, new Date()),
        ),
      )
      .returning()
    return spent.length > 0
  }

export async function setupOptions(ctx: Context, request: FastifyRequest, auth: Auth) {
  const existing = await ctx.db.select().from(passkeys).where(eq(passkeys.userId, auth.userId))
  if (existing.length >= limits.passkeysPerUser) {
    throw new HttpError(409, "conflict", "Too many passkeys. Remove one first.")
  }
  const options = await generateRegistrationOptions({
    rpName: "Whispr",
    rpID: siteOf(ctx, request).site,
    userID: Uint8Array.from(Buffer.from(auth.userId.replaceAll("-", ""), "hex")),
    userName: auth.username,
    userDisplayName: auth.username,
    timeout: TIMEOUT,
    excludeCredentials: existing.map((row) => ({ id: row.credentialId })),
    // It replaces the password and the code, so it has to check who is holding it.
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  })
  await remember(ctx, options.challenge, auth.userId)
  return options
}

export async function savePasskey(
  ctx: Context,
  request: FastifyRequest,
  userId: string,
  name: string,
  passkey: NewPasskey,
) {
  const { origin, site } = siteOf(ctx, request)
  const result = await verifyRegistrationResponse({
    response: { ...passkey, clientExtensionResults: {} },
    expectedChallenge: spend(ctx, userId),
    expectedOrigin: origin,
    expectedRPID: site,
    requireUserVerification: true,
  }).catch(() => null)
  if (!result?.verified) {
    throw new HttpError(400, "bad_request", "That passkey couldn't be checked. Try again.")
  }
  const { id, publicKey, counter } = result.registrationInfo.credential
  try {
    await ctx.db.insert(passkeys).values({
      userId,
      credentialId: id,
      publicKey: Buffer.from(publicKey).toString("base64url"),
      counter,
      name,
      site,
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "conflict", "That passkey is already in use")
    }
    throw error
  }
}

export async function signInOptions(ctx: Context, request: FastifyRequest) {
  const options = await generateAuthenticationOptions({
    rpID: siteOf(ctx, request).site,
    timeout: TIMEOUT,
    userVerification: "required",
  })
  await remember(ctx, options.challenge, null)
  return options
}

/** The account a passkey opens. Throws unless the signature, address and challenge all hold. */
export async function ownerOf(ctx: Context, request: FastifyRequest, passkey: UsedPasskey) {
  const { origin, site } = siteOf(ctx, request)
  const [found] = await ctx.db
    .select({ key: passkeys, user: users })
    .from(passkeys)
    .innerJoin(users, eq(users.id, passkeys.userId))
    .where(eq(passkeys.credentialId, passkey.id))
  const result =
    found &&
    (await verifyAuthenticationResponse({
      response: { ...passkey, clientExtensionResults: {} },
      expectedChallenge: spend(ctx, null),
      expectedOrigin: origin,
      expectedRPID: site,
      requireUserVerification: true,
      credential: {
        id: found.key.credentialId,
        publicKey: Uint8Array.from(Buffer.from(found.key.publicKey, "base64url")),
        counter: found.key.counter,
      },
    }).catch(() => null))
  if (!result?.verified) {
    throw new HttpError(
      401,
      "unauthorized",
      "That passkey doesn't open an account here. Sign in with your password.",
    )
  }
  await ctx.db
    .update(passkeys)
    .set({ counter: result.authenticationInfo.newCounter })
    .where(eq(passkeys.id, found!.key.id))
  return found!.user
}
