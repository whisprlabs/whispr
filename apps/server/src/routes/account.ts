import { randomUUID } from "node:crypto"
import { schema, type Transaction } from "@whispr/database"
import {
  addPasskeyBody,
  changePasswordBody,
  defaultPrivacy,
  emailCodeBody,
  idParams,
  keyPackagesBody,
  limits,
  loginBody,
  passkeyLoginBody,
  passwordConfirmBody,
  profileBody,
  recoverBody,
  recoverByEmailBody,
  recoverCodeBody,
  recoveryEmailBody,
  registerBody,
  twoStepBody,
  type AuthResult,
  type Device,
  type Me,
  type NewDevice,
  type Passkey,
} from "@whispr/protocol"
import { and, count, eq, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm"
import type { FastifyInstance, FastifyReply } from "fastify"
import { approved, clearSession, signedIn, startSession } from "../auth.ts"
import { clientAddress, type Context } from "../context.ts"
import { checkDomains } from "../email.ts"
import { HttpError, isUniqueViolation, notFound } from "../errors.ts"
import { ownerOf, savePasskey, setupOptions, signInOptions } from "../passkeys.ts"
import { announce, conversationAudience, privacyOf, publicUser } from "../people.ts"
import {
  checkCode,
  fingerprint,
  noSuchCode,
  offersRecoveryEmail,
  sendCode,
  spendEmailCode,
} from "../recovery-email.ts"
import { hashPassword, hashRecoveryCode, newRecoveryCode, verifyPassword } from "../secrets.ts"
import { stepOf } from "../two-step.ts"
import { leaveConversation } from "./conversations.ts"
import { mailSettings } from "./mail.ts"

const {
  blobs,
  contacts,
  devices,
  emailCodes,
  keyPackages,
  members,
  passkeys,
  recoveryCodes,
  sessions,
  users,
} = schema
type User = typeof users.$inferSelect
const badLogin = () => new HttpError(401, "unauthorized", "Wrong username or password")
const usernameTaken = () => new HttpError(409, "username_taken", "That username is taken")

export function accountRoutes(app: FastifyInstance, ctx: Context) {
  const { db, state, limiter, config } = ctx

  async function loadMe(userId: string, deviceId: string): Promise<Me> {
    const [user] = await db.select().from(users).where(eq(users.id, userId))
    const [device] = await db.select().from(devices).where(eq(devices.id, deviceId))
    const [codes] = await db
      .select({ left: count() })
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, userId))
    return {
      ...publicUser(user!, true),
      privacy: privacyOf(user!),
      role: user!.role,
      deviceId,
      deviceApproved: device!.approvedAt !== null,
      recoveryCodesLeft: codes!.left,
      twoStep: user!.totpSecret !== null,
      recoveryEmail: offersRecoveryEmail(config) ? user!.recoveryEmail !== null : null,
      mail: await mailSettings(ctx, userId),
    }
  }

  async function storeKeyPackages(tx: Transaction, deviceId: string, keys: NewDevice | KeySet) {
    await tx.delete(keyPackages).where(eq(keyPackages.deviceId, deviceId))
    await tx
      .insert(keyPackages)
      .values([
        ...keys.keyPackages.map((data) => ({ deviceId, data })),
        { deviceId, data: keys.lastResort, lastResort: true },
      ])
  }
  type KeySet = Pick<NewDevice, "keyPackages" | "lastResort">

  async function addDevice(tx: Transaction, userId: string, device: NewDevice, approve: boolean) {
    const active = and(eq(devices.userId, userId), isNull(devices.revokedAt))
    const [total] = await tx.select({ n: count() }).from(devices).where(active)
    if (total!.n >= limits.devicesPerUser) {
      throw new HttpError(409, "conflict", "Too many devices. Remove one in Settings first.")
    }
    try {
      await tx.insert(devices).values({
        id: device.id,
        userId,
        name: device.name,
        signatureKey: device.signatureKey,
        approvedAt: approve ? new Date() : null,
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new HttpError(409, "conflict", "This device is already registered")
      }
      throw error
    }
    await storeKeyPackages(tx, device.id, device)
  }

  async function issueRecoveryCodes(tx: Transaction, userId: string) {
    const codes = Array.from({ length: 8 }, newRecoveryCode)
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId))
    await tx
      .insert(recoveryCodes)
      .values(codes.map((code) => ({ codeHash: hashRecoveryCode(code), userId })))
    return codes
  }

  const rosterChanged = (userId: string) => announce(ctx, userId)

  async function confirmPassword(userId: string, password: string) {
    limiter.hit("confirm", userId, 10, 900)
    const [user] = await db.select().from(users).where(eq(users.id, userId))
    if (!(await verifyPassword(password, user?.passwordHash))) {
      throw new HttpError(403, "forbidden", "That password is wrong")
    }
  }

  /** Each code works once, so one that was read over a shoulder is already worthless. */
  async function spendCode(userId: string, secret: string, code: string) {
    limiter.hit("code", userId, 10, 900)
    const step = stepOf(secret, code)
    if (step === undefined) {
      throw new HttpError(401, "unauthorized", "That code doesn't match. Try the newest one.")
    }
    const spent = await db
      .update(users)
      .set({ totpStep: step })
      .where(and(eq(users.id, userId), or(isNull(users.totpStep), lt(users.totpStep, step))))
      .returning({ id: users.id })
    if (spent.length === 0) {
      throw new HttpError(401, "unauthorized", "That code was already used. Wait for the next one.")
    }
  }

  /** For someone who has just proved who they are. */
  async function signIn(user: User, device: NewDevice, reply: FastifyReply): Promise<AuthResult> {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ n: count() })
        .from(devices)
        .where(
          and(
            eq(devices.userId, user.id),
            isNotNull(devices.approvedAt),
            isNull(devices.revokedAt),
          ),
        )
      // With no other device left there is nobody to approve this one.
      await addDevice(tx, user.id, device, existing!.n === 0)
      await startSession(tx, reply, device.id)
    })
    await rosterChanged(user.id)
    return { me: await loadMe(user.id, device.id) }
  }
  const refuseSuspended = (user: User) => {
    if (user.suspendedAt) {
      throw new HttpError(403, "account_suspended", "This account is suspended")
    }
  }

  /** Every device except `keep` loses its session now and its group keys at the next commit. */
  async function revokeOthers(tx: Transaction, userId: string, keep: string) {
    const revoked = await tx
      .update(devices)
      .set({ revokedAt: new Date() })
      .where(and(eq(devices.userId, userId), ne(devices.id, keep), isNull(devices.revokedAt)))
      .returning({ id: devices.id })
    for (const { id } of revoked) await tx.delete(sessions).where(eq(sessions.deviceId, id))
    return revoked.map((row) => row.id)
  }
  /** Leaves one device and no passkeys, for someone who got back in. Returns the devices it ended. */
  async function startOver(
    tx: Transaction,
    userId: string,
    device: NewDevice,
    reply: FastifyReply,
  ) {
    await tx.delete(passkeys).where(eq(passkeys.userId, userId))
    const revoked = await revokeOthers(tx, userId, device.id)
    await addDevice(tx, userId, device, true)
    await startSession(tx, reply, device.id)
    return revoked
  }
  const disconnect = (userId: string, deviceIds: string[]) => {
    for (const deviceId of deviceIds) state.publish([userId], { t: "revoked", deviceId })
  }

  app.post("/auth/register", async (request, reply: FastifyReply): Promise<AuthResult> => {
    limiter.hit("register", clientAddress(config, request), 5, 3600)
    const body = registerBody.parse(request.body)
    const passwordHash = await hashPassword(body.password)
    const userId = randomUUID()
    const codes = await db.transaction(async (tx) => {
      try {
        await tx.insert(users).values({
          id: userId,
          username: body.username,
          displayName: body.displayName,
          passwordHash,
          privacy: defaultPrivacy,
        })
      } catch (error) {
        if (isUniqueViolation(error)) throw usernameTaken()
        throw error
      }
      await addDevice(tx, userId, body.device, true)
      await startSession(tx, reply, body.device.id)
      return issueRecoveryCodes(tx, userId)
    })
    return { me: await loadMe(userId, body.device.id), recoveryCodes: codes }
  })

  app.post("/auth/login", async (request, reply): Promise<AuthResult> => {
    limiter.hit("login-address", clientAddress(config, request), 20, 900)
    const body = loginBody.parse(request.body)
    limiter.hit("login-name", body.username, 30, 900)
    const [user] = await db.select().from(users).where(eq(users.username, body.username))
    if (!(await verifyPassword(body.password, user?.passwordHash)) || !user) throw badLogin()
    refuseSuspended(user)
    if (user.totpSecret) {
      if (!body.code) {
        // Only an app from before two-step sign-in ever shows this text.
        throw new HttpError(401, "code_needed", "This account needs a code. Update Whispr first.")
      }
      await spendCode(user.id, user.totpSecret, body.code)
    }
    return signIn(user, body.device, reply)
  })

  app.post("/auth/passkey/options", async (request) => {
    limiter.hit("passkey-options", clientAddress(config, request), 30, 900)
    return signInOptions(ctx, request)
  })

  app.post("/auth/passkey", async (request, reply): Promise<AuthResult> => {
    limiter.hit("login-address", clientAddress(config, request), 20, 900)
    const body = passkeyLoginBody.parse(request.body)
    const user = await ownerOf(ctx, request, body.passkey)
    refuseSuspended(user)
    return signIn(user, body.device, reply)
  })

  app.post("/auth/recover", async (request, reply): Promise<AuthResult> => {
    limiter.hit("recover", clientAddress(config, request), 10, 3600)
    const body = recoverBody.parse(request.body)
    const passwordHash = await hashPassword(body.newPassword)
    const { userId, revoked } = await db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.username, body.username))
      const used = user
        ? await tx
            .delete(recoveryCodes)
            .where(
              and(
                eq(recoveryCodes.userId, user.id),
                eq(recoveryCodes.codeHash, hashRecoveryCode(body.code)),
              ),
            )
            .returning()
        : []
      if (!user || used.length === 0) {
        throw new HttpError(401, "unauthorized", "That username and code don't match")
      }
      // For a lost phone as much as a forgotten password, and nobody else keeps a way in.
      await tx
        .update(users)
        .set({ passwordHash, totpSecret: null, totpStep: null, recoveryEmail: null })
        .where(eq(users.id, user.id))
      await tx.delete(emailCodes).where(eq(emailCodes.userId, user.id))
      return { userId: user.id, revoked: await startOver(tx, user.id, body.device, reply) }
    })
    disconnect(userId, revoked)
    await rosterChanged(userId)
    return { me: await loadMe(userId, body.device.id) }
  })

  const requireRecoveryEmail = () => {
    if (!offersRecoveryEmail(config)) throw notFound("This server doesn't do recovery by email")
  }

  app.post("/auth/recover/email/code", async (request) => {
    requireRecoveryEmail()
    limiter.hit("recover-email", clientAddress(config, request), 20, 3600)
    const { username, email } = recoverCodeBody.parse(request.body)
    // Before looking, so that running into it says nothing about who uses which address.
    limiter.hit("email-to", email.toLowerCase(), 5, 3600)
    const [user] = await db.select().from(users).where(eq(users.username, username))
    if (user?.recoveryEmail && user.recoveryEmail === fingerprint(config, user.id, email)) {
      // Not waited for, because the time it takes would give away that the address is right.
      sendCode(ctx, user.id, "recover", email).catch(() =>
        // The reason can contain the address.
        request.log.warn("A recovery code couldn't be sent"),
      )
    }
    return { ok: true }
  })

  app.post("/auth/recover/email", async (request, reply): Promise<AuthResult> => {
    requireRecoveryEmail()
    limiter.hit("recover-email", clientAddress(config, request), 20, 3600)
    const body = recoverByEmailBody.parse(request.body)
    const [user] = await db.select().from(users).where(eq(users.username, body.username))
    if (!user) throw noSuchCode()
    const sent = await checkCode(ctx, user.id, "recover", body.emailCode)
    if (sent.fingerprint !== user.recoveryEmail) throw noSuchCode()
    refuseSuspended(user)
    // Email alone must not be a way around the second step.
    if (user.totpSecret) {
      if (!body.code) {
        throw new HttpError(401, "code_needed", "This account also needs your authenticator's code")
      }
      await spendCode(user.id, user.totpSecret, body.code)
    }
    const passwordHash = await hashPassword(body.newPassword)
    const revoked = await db.transaction(async (tx) => {
      await spendEmailCode(tx, sent)
      await tx.update(users).set({ passwordHash }).where(eq(users.id, user.id))
      return startOver(tx, user.id, body.device, reply)
    })
    disconnect(user.id, revoked)
    await rosterChanged(user.id)
    return { me: await loadMe(user.id, body.device.id) }
  })

  app.post("/auth/logout", async (request, reply) => {
    const auth = signedIn(request)
    // The client wipes its keys on the way out, so the device can never come back.
    await db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, auth.deviceId))
    await db.delete(sessions).where(eq(sessions.deviceId, auth.deviceId))
    clearSession(reply)
    disconnect(auth.userId, [auth.deviceId])
    await rosterChanged(auth.userId)
    return { ok: true }
  })

  app.get("/me", async (request) => {
    const auth = signedIn(request)
    return loadMe(auth.userId, auth.deviceId)
  })

  app.patch("/me", async (request) => {
    const auth = approved(request)
    const body = profileBody.parse(request.body)
    if (body.username !== undefined) limiter.hit("rename", auth.userId, 3, 86_400)
    if (body.avatarId) {
      const [blob] = await db.select().from(blobs).where(eq(blobs.id, body.avatarId))
      if (!blob?.avatar || blob.ownerId !== auth.userId) throw notFound("Upload the image first")
    }
    if (Object.keys(body).length > 0) {
      try {
        const { privacy, ...profile } = body
        await db
          .update(users)
          .set({
            ...profile,
            // An admin vouched for the old name, not for whatever comes next.
            ...(profile.username !== undefined &&
              profile.username !== auth.username && { verified: false, staff: false }),
            // Merged by the database, so two changes at once cannot undo each other.
            ...(privacy && { privacy: sql`${users.privacy} || ${JSON.stringify(privacy)}::jsonb` }),
          })
          .where(eq(users.id, auth.userId))
      } catch (error) {
        if (isUniqueViolation(error)) throw usernameTaken()
        throw error
      }
      await rosterChanged(auth.userId)
      if (body.privacy) {
        const rows = await db
          .select({ id: contacts.contactId })
          .from(contacts)
          .where(eq(contacts.userId, auth.userId))
        // They load presence again, so hiding it takes effect at once.
        state.publish(
          rows.map((row) => row.id),
          { t: "contacts" },
        )
      }
    }
    return loadMe(auth.userId, auth.deviceId)
  })

  app.post("/me/password", async (request) => {
    const auth = approved(request)
    const body = changePasswordBody.parse(request.body)
    await confirmPassword(auth.userId, body.password)
    const passwordHash = await hashPassword(body.newPassword)
    await db.update(users).set({ passwordHash }).where(eq(users.id, auth.userId))
    return { ok: true }
  })

  app.post("/me/recovery-codes", async (request) => {
    const auth = approved(request)
    await confirmPassword(auth.userId, passwordConfirmBody.parse(request.body).password)
    return { codes: await db.transaction((tx) => issueRecoveryCodes(tx, auth.userId)) }
  })

  app.put("/me/two-step", async (request) => {
    const auth = approved(request)
    const body = twoStepBody.parse(request.body)
    await confirmPassword(auth.userId, body.password)
    const step = stepOf(body.secret, body.code)
    if (step === undefined) {
      throw new HttpError(400, "bad_request", "That code doesn't match. Try the newest one.")
    }
    await db
      .update(users)
      .set({ totpSecret: body.secret, totpStep: step })
      .where(eq(users.id, auth.userId))
    return { ok: true }
  })

  app.post("/me/two-step/off", async (request) => {
    const auth = approved(request)
    await confirmPassword(auth.userId, passwordConfirmBody.parse(request.body).password)
    await db
      .update(users)
      .set({ totpSecret: null, totpStep: null })
      .where(eq(users.id, auth.userId))
    return { ok: true }
  })

  app.post("/me/recovery-email", async (request) => {
    const auth = approved(request)
    requireRecoveryEmail()
    const { password, email } = recoveryEmailBody.parse(request.body)
    await confirmPassword(auth.userId, password)
    if (email.toLowerCase().endsWith(`@${config.MAIL_DOMAIN}`)) {
      throw new HttpError(
        400,
        "bad_request",
        "Use an address somewhere else. You couldn't read this one while you're locked out.",
      )
    }
    limiter.hit("email-add", auth.userId, 5, 86_400)
    limiter.hit("email-add-address", clientAddress(config, request), 10, 86_400)
    limiter.hit("email-to", email.toLowerCase(), 5, 3600)
    await checkDomains(config, [email])
    await sendCode(ctx, auth.userId, "add", email)
    return { ok: true }
  })

  app.post("/me/recovery-email/confirm", async (request) => {
    const auth = approved(request)
    requireRecoveryEmail()
    const { emailCode } = emailCodeBody.parse(request.body)
    const sent = await checkCode(ctx, auth.userId, "add", emailCode)
    await db.transaction(async (tx) => {
      await spendEmailCode(tx, sent)
      await tx
        .update(users)
        .set({ recoveryEmail: sent.fingerprint })
        .where(eq(users.id, auth.userId))
    })
    return { ok: true }
  })

  app.post("/me/recovery-email/off", async (request) => {
    const auth = approved(request)
    await confirmPassword(auth.userId, passwordConfirmBody.parse(request.body).password)
    await db.transaction(async (tx) => {
      await tx.delete(emailCodes).where(eq(emailCodes.userId, auth.userId))
      await tx.update(users).set({ recoveryEmail: null }).where(eq(users.id, auth.userId))
    })
    return { ok: true }
  })

  app.get("/me/passkeys", async (request): Promise<Passkey[]> => {
    const auth = approved(request)
    const rows = await db
      .select()
      .from(passkeys)
      .where(eq(passkeys.userId, auth.userId))
      .orderBy(passkeys.createdAt)
    return rows.map(({ id, name, site, createdAt }) => ({
      id,
      name,
      site,
      createdAt: createdAt.toISOString(),
    }))
  })

  app.post("/me/passkeys/options", async (request) => {
    const auth = approved(request)
    await confirmPassword(auth.userId, passwordConfirmBody.parse(request.body).password)
    return setupOptions(ctx, request, auth)
  })

  app.post("/me/passkeys", async (request) => {
    const auth = approved(request)
    const body = addPasskeyBody.parse(request.body)
    // The challenge inside only exists because the password was right a moment ago.
    await savePasskey(ctx, request, auth.userId, body.name, body.passkey)
    return { ok: true }
  })

  app.delete("/me/passkeys/:id", async (request) => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    const removed = await db
      .delete(passkeys)
      .where(and(eq(passkeys.id, id), eq(passkeys.userId, auth.userId)))
      .returning({ id: passkeys.id })
    if (removed.length === 0) throw notFound("That passkey is gone")
    return { ok: true }
  })

  app.post("/me/delete", async (request, reply) => {
    const auth = signedIn(request)
    await confirmPassword(auth.userId, passwordConfirmBody.parse(request.body).password)
    const audience = await conversationAudience(db, auth.userId)
    const groups = await db
      .select({ id: members.conversationId })
      .from(members)
      .where(and(eq(members.userId, auth.userId), eq(members.role, "owner")))
    const files = await db
      .select({ id: blobs.id })
      .from(blobs)
      .where(eq(blobs.ownerId, auth.userId))
    const deviceIds = await db
      .select({ id: devices.id })
      .from(devices)
      .where(eq(devices.userId, auth.userId))
    await db.transaction(async (tx) => {
      for (const { id } of groups) await leaveConversation(tx, id, auth.userId)
      await tx.delete(blobs).where(eq(blobs.ownerId, auth.userId))
      await tx.delete(users).where(eq(users.id, auth.userId))
    })
    await Promise.all(files.map(({ id }) => ctx.blobs.remove(id)))
    clearSession(reply)
    disconnect(
      auth.userId,
      deviceIds.map((row) => row.id),
    )
    for (const [conversationId, people] of audience) {
      state.publish(people, { t: "conversation", conversationId })
    }
    return { ok: true }
  })

  // ---- devices ----

  app.get("/devices", async (request): Promise<Device[]> => {
    const auth = signedIn(request)
    const rows = await db
      .select()
      .from(devices)
      .where(and(eq(devices.userId, auth.userId), isNull(devices.revokedAt)))
      .orderBy(devices.createdAt)
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      signatureKey: row.signatureKey,
      approved: row.approvedAt !== null,
      current: row.id === auth.deviceId,
      createdAt: row.createdAt.toISOString(),
      lastSeenDay: row.lastSeenDay,
    }))
  })

  app.post("/devices/:id/approve", async (request) => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    const updated = await db
      .update(devices)
      .set({ approvedAt: new Date() })
      .where(and(eq(devices.id, id), eq(devices.userId, auth.userId), isNull(devices.revokedAt)))
      .returning()
    if (updated.length === 0) throw notFound("That device is gone")
    await rosterChanged(auth.userId)
    return { ok: true }
  })

  app.delete("/devices/:id", async (request) => {
    const auth = approved(request)
    const { id } = idParams.parse(request.params)
    if (id === auth.deviceId) throw new HttpError(400, "bad_request", "Log out instead")
    const updated = await db
      .update(devices)
      .set({ revokedAt: new Date() })
      .where(and(eq(devices.id, id), eq(devices.userId, auth.userId), isNull(devices.revokedAt)))
      .returning()
    if (updated.length === 0) throw notFound("That device is gone")
    await db.delete(sessions).where(eq(sessions.deviceId, id))
    disconnect(auth.userId, [id])
    await rosterChanged(auth.userId)
    return { ok: true }
  })

  /** For someone who still has the password but no longer has any approved device. */
  app.post("/devices/takeover", async (request) => {
    const auth = signedIn(request)
    await confirmPassword(auth.userId, passwordConfirmBody.parse(request.body).password)
    const revoked = await db.transaction(async (tx) => {
      const ids = await revokeOthers(tx, auth.userId, auth.deviceId)
      await tx.update(devices).set({ approvedAt: new Date() }).where(eq(devices.id, auth.deviceId))
      return ids
    })
    disconnect(auth.userId, revoked)
    await rosterChanged(auth.userId)
    return { ok: true }
  })

  app.get("/key-packages", async (request) => {
    const auth = signedIn(request)
    const rows = await db
      .select({ lastResort: keyPackages.lastResort, createdAt: keyPackages.createdAt })
      .from(keyPackages)
      .where(eq(keyPackages.deviceId, auth.deviceId))
    return {
      left: rows.filter((row) => !row.lastResort).length,
      oldest: rows.map((row) => row.createdAt.toISOString()).sort()[0] ?? null,
    }
  })

  app.put("/key-packages", async (request) => {
    const auth = signedIn(request)
    limiter.hit("key-packages", auth.deviceId, 20, 3600)
    const body = keyPackagesBody.parse(request.body)
    await db.transaction((tx) => storeKeyPackages(tx, auth.deviceId, body))
    return { ok: true }
  })
}
