import { createHmac, timingSafeEqual } from "node:crypto"
import { Readable } from "node:stream"
import { sealOutsideMail } from "@whispr/crypto"
import { schema } from "@whispr/database"
import {
  emailBody,
  idParams,
  limits,
  mailAddressBody,
  mailEnvelope,
  mailKeyBody,
  mailRosterBody,
  username,
  type MailDevice,
  type MailEnvelope,
  type MailRoster,
  type WaitingMail,
} from "@whispr/protocol"
import { and, eq, inArray, isNotNull, isNull, notExists, sum } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { approved } from "../auth.ts"
import type { Context } from "../context.ts"
import { checkDomains, sendEmail } from "../email.ts"
import { HttpError, isUniqueViolation, notFound } from "../errors.ts"
import { allows, blockedEitherWay, contactOf, privacyOf, publicUser } from "../people.ts"
import { sha256 } from "../secrets.ts"
import { storeBlob } from "../storage.ts"

const { blobs, devices, mail, mailAddresses, mailDeliveries, users } = schema
/** The list of keys that comes before a mail, and the little that sealing adds. */
const ENVELOPE_BYTES = 300_000
const MOST_BYTES = limits.mailBytes + ENVELOPE_BYTES
/**
 * Nobody gets these addresses. Certificate authorities send proof of owning a domain to some of
 * them, and the rest would let someone pass for the people who run the server.
 */
const RESERVED = new Set(
  "abuse admin administrator hostmaster info mail mailer_daemon no_reply noreply postmaster root security ssl ssladmin ssladministrator sslwebmaster support sysadmin webmaster whois".split(
    " ",
  ),
)

async function collect(body: Readable, most: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > most) throw new HttpError(413, "too_large", "That mail is too large")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** A length, the envelope as JSON, and then the sealed mail. */
function unpack(body: Buffer): { envelope: MailEnvelope; sealed: Buffer } {
  const length = body.length > 4 ? body.readUInt32LE(0) : Infinity
  if (length > ENVELOPE_BYTES || body.length <= 4 + length) {
    throw new HttpError(400, "bad_request", "Malformed mail")
  }
  let json: unknown
  try {
    json = JSON.parse(body.toString("utf8", 4, 4 + length))
  } catch {
    throw new HttpError(400, "bad_request", "Malformed mail")
  }
  return { envelope: mailEnvelope.parse(json), sealed: body.subarray(4 + length) }
}

/** Devices that can open mail. One that hasn't made its key yet is left out. */
async function mailDevices({ db }: Context, userIds: string[]): Promise<MailDevice[]> {
  const rows = await db
    .select()
    .from(devices)
    .where(
      and(
        inArray(devices.userId, userIds),
        isNotNull(devices.approvedAt),
        isNull(devices.revokedAt),
        isNotNull(devices.mailKey),
      ),
    )
  return rows.map(({ id, userId, signatureKey, mailKey, mailKeySignature }) => ({
    id,
    userId,
    signatureKey,
    mailKey: mailKey!,
    mailKeySignature: mailKeySignature!,
  }))
}

export async function mailSettings({ db, config }: Context, userId: string) {
  if (!config.MAIL_DOMAIN) return null
  const rows = await db
    .select({ name: mailAddresses.name })
    .from(mailAddresses)
    .where(and(eq(mailAddresses.userId, userId), mailAddresses.active))
  return {
    domain: config.MAIL_DOMAIN,
    addresses: rows.map((row) => row.name),
    sends: config.MAIL_SEND_URL !== undefined,
    site: config.MAIL_ORIGIN ?? null,
  }
}

/** Mailbox providers cut long lists too, and keep the first mail and the newest. */
function references(answers: string[]) {
  const [first, ...rest] = answers
  const kept: string[] = []
  let size = first?.length ?? 0
  for (const id of rest.reverse()) {
    if ((size += id.length + 1) > 2000) break
    kept.unshift(id)
  }
  return [first, ...kept].join(" ")
}

export function mailRoutes(app: FastifyInstance, ctx: Context) {
  const { db, state, limiter, config } = ctx

  async function requireMailbox(userId: string) {
    const [me] = await db.select().from(users).where(eq(users.id, userId))
    if (!me?.verified) {
      throw new HttpError(403, "forbidden", "Whispr Mail is for verified accounts")
    }
    return me
  }

  /** The same answer for "blocked you", "contacts only" and "no such person". */
  async function requireReachable(userId: string, targets: string[], sending: boolean) {
    if (targets.length === 0) return []
    await requireMailbox(userId)
    const refusal = new HttpError(
      403,
      "not_accepting_messages",
      "One or more of these people aren't accepting mail from you",
    )
    const people = await db.select().from(users).where(inArray(users.id, targets))
    if (people.length !== targets.length) throw refusal
    if (await blockedEitherWay(db, userId, targets)) throw refusal
    const known = await contactOf(db, userId, targets)
    for (const person of people) {
      if (person.suspendedAt || !allows(privacyOf(person).messages, known.has(person.id))) {
        throw refusal
      }
      // Everyone can see who has the badge, so this gives nothing away.
      if (!person.verified) {
        throw new HttpError(
          403,
          "not_accepting_messages",
          `${person.displayName} doesn't have Whispr Mail. It's for verified accounts.`,
        )
      }
      if (sending && !known.has(person.id)) limiter.hit("mail-stranger", userId, 20, 86_400)
    }
    return people.map((person) => publicUser(person, known.has(person.id)))
  }
  const others = (ids: string[], userId: string) => [...new Set(ids)].filter((id) => id !== userId)

  app.put("/mail/key", async (request) => {
    const { deviceId } = approved(request)
    const { key, signature } = mailKeyBody.parse(request.body)
    await db
      .update(devices)
      .set({ mailKey: key, mailKeySignature: signature })
      .where(eq(devices.id, deviceId))
    return { ok: true }
  })

  app.post("/mail/roster", async (request): Promise<MailRoster> => {
    const { userId } = approved(request)
    limiter.hit("mail-roster", userId, 120, 60)
    const targets = others(mailRosterBody.parse(request.body).userIds, userId)
    const people = await requireReachable(userId, targets, false)
    return { users: people, devices: await mailDevices(ctx, [userId, ...targets]) }
  })

  app.post("/mail", { bodyLimit: MOST_BYTES }, async (request) => {
    const auth = approved(request)
    if (!(request.body instanceof Readable))
      throw new HttpError(400, "bad_request", "Malformed mail")
    const { envelope, sealed } = unpack(await collect(request.body, MOST_BYTES))
    const targets = others(envelope.to, auth.userId)
    // Notes between my own devices are many and small, and must not use up what I can send.
    if (targets.length > 0) limiter.hit("mail", auth.userId, 300, 3600)
    else limiter.hit("mail-own", auth.userId, 3000, 3600)
    const people = await requireReachable(auth.userId, targets, true)

    const expected = (await mailDevices(ctx, [auth.userId, ...targets])).filter(
      (device) => device.id !== auth.deviceId,
    )
    for (const person of people) {
      if (expected.some((device) => device.userId === person.id)) continue
      throw new HttpError(
        409,
        "conflict",
        `${person.displayName} can't get mail yet. They have to open the newest Whispr once first.`,
      )
    }
    const given = new Set(envelope.keys.map((key) => key.deviceId))
    if (
      given.size !== envelope.keys.length ||
      given.size !== expected.length ||
      !expected.every((device) => given.has(device.id))
    ) {
      throw new HttpError(409, "roster_changed", "Someone's devices changed. Try again.")
    }

    const [sender] = await db.select().from(devices).where(eq(devices.id, auth.deviceId))
    try {
      await storeBlob(
        ctx,
        Readable.from([sealed]),
        { ownerId: auth.userId, avatar: false },
        { allowed: MOST_BYTES, expected: sealed.length },
        async (tx, blobId) => {
          await tx.insert(mail).values({
            id: envelope.id,
            blobId,
            senderId: auth.userId,
            senderDeviceId: auth.deviceId,
            senderKey: sender!.signatureKey,
          })
          await tx
            .insert(mailDeliveries)
            .values(envelope.keys.map((key) => ({ ...key, mailId: envelope.id })))
        },
      )
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      // Sent again because the first answer got lost.
      const [existing] = await db.select().from(mail).where(eq(mail.id, envelope.id))
      if (existing?.senderDeviceId !== auth.deviceId) {
        throw new HttpError(409, "conflict", "That mail already exists")
      }
    }
    state.publish([auth.userId, ...targets], { t: "mail" })
    return { at: new Date().toISOString() }
  })

  /**
   * The answer to each email, so that asking again after a lost connection doesn't send it twice.
   * shortcut: only this process remembers, for an hour. Use the database once several run.
   */
  const emails = new Map<string, Promise<string>>()

  app.post("/mail/email", { bodyLimit: 2 * limits.emailBytes }, async (request) => {
    const { userId, username: name } = approved(request)
    const me = await requireMailbox(userId)
    const { MAIL_DOMAIN: domain, MAIL_SEND_URL } = config
    if (!domain || !MAIL_SEND_URL) throw notFound("This server doesn't send email")
    const body = emailBody.parse(request.body)
    const deliver = async () => {
      const to = [...new Set(body.to)]
      if (to.some((address) => address.toLowerCase().endsWith(`@${domain}`))) {
        throw new HttpError(400, "bad_request", "Use a Whispr username for people on Whispr")
      }
      const size = body.files.reduce((sum, file) => sum + file.data.length * 0.75, 0)
      if (size > limits.emailBytes) {
        throw new HttpError(413, "too_large", "The files in an email can be 18 MB together")
      }
      const mine = (await mailSettings(ctx, userId))?.addresses ?? []
      const address = mine.includes(name) ? name : mine[0]
      if (!address) {
        throw new HttpError(409, "conflict", "Turn on your address in Settings, Mail first")
      }
      limiter.hit("mail-check", userId, 200, 3600)
      await checkDomains(config, to)
      for (const _ of to) limiter.hit("mail-email", userId, limits.emailsPerDay, 86_400)

      return sendEmail(config, {
        from: { email: `${address}@${domain}`, name: me.displayName },
        to,
        subject: body.subject.replace(/\p{Cc}+/gu, " ") || "No subject",
        text: body.text || " ",
        ...(body.html && { html: body.html }),
        attachments: body.files.map((file) => ({
          content: file.data,
          filename: file.name,
          type: file.mime || "application/octet-stream",
          disposition: "attachment",
        })),
        headers:
          body.answers.length > 0
            ? { "In-Reply-To": body.answers.at(-1)!, References: references(body.answers) }
            : {},
      })
    }
    const key = `${userId} ${body.id}`
    let sending = emails.get(key)
    if (!sending) {
      // Remembered before anything is waited for, or two at the same moment would both be sent.
      emails.set(key, (sending = deliver()))
      const forget = () => emails.delete(key)
      sending.then(() => setTimeout(forget, 3_600_000).unref(), forget)
    }
    return { messageId: await sending }
  })

  app.get("/mail", async (request): Promise<WaitingMail[]> => {
    const { userId, deviceId } = approved(request)
    const rows = await db
      .select({ mail, sealedKey: mailDeliveries.sealedKey, sender: users })
      .from(mailDeliveries)
      .innerJoin(mail, eq(mail.id, mailDeliveries.mailId))
      .leftJoin(users, eq(users.id, mail.senderId))
      .where(eq(mailDeliveries.deviceId, deviceId))
      .orderBy(mail.at)
      .limit(50)
    const known = await contactOf(
      db,
      userId,
      rows.flatMap((row) => row.sender?.id ?? []),
    )
    return rows.map(({ mail: { id, at, senderDeviceId, senderKey }, sealedKey, sender }) => ({
      id,
      sealedKey,
      at: at.toISOString(),
      from:
        senderDeviceId && senderKey
          ? {
              user: sender && publicUser(sender, known.has(sender.id)),
              deviceId: senderDeviceId,
              signatureKey: senderKey,
            }
          : null,
    }))
  })

  app.get("/mail/:id", async (request, reply) => {
    const { deviceId } = approved(request)
    const { id } = idParams.parse(request.params)
    const [row] = await db
      .select({ blobId: mail.blobId, size: blobs.size })
      .from(mailDeliveries)
      .innerJoin(mail, eq(mail.id, mailDeliveries.mailId))
      .innerJoin(blobs, eq(blobs.id, mail.blobId))
      .where(and(eq(mailDeliveries.mailId, id), eq(mailDeliveries.deviceId, deviceId)))
    if (!row) throw notFound("That mail is no longer here")
    return reply
      .header("content-type", "application/octet-stream")
      .header("content-disposition", "attachment")
      .header("content-length", row.size)
      .send(ctx.blobs.read(row.blobId))
  })

  /** This device has it. Once all of them do, the server forgets it. */
  app.delete("/mail/:id", async (request) => {
    const { deviceId } = approved(request)
    const { id } = idParams.parse(request.params)
    await db
      .delete(mailDeliveries)
      .where(and(eq(mailDeliveries.mailId, id), eq(mailDeliveries.deviceId, deviceId)))
    const waiting = db.select().from(mailDeliveries).where(eq(mailDeliveries.mailId, id))
    const [gone] = await db
      .delete(mail)
      .where(and(eq(mail.id, id), notExists(waiting)))
      .returning()
    if (gone) {
      await db.delete(blobs).where(eq(blobs.id, gone.blobId))
      await ctx.blobs.remove(gone.blobId)
    }
    return { ok: true }
  })

  app.put("/mail/address", async (request) => {
    const { userId, username: name } = approved(request)
    const { on } = mailAddressBody.parse(request.body)
    if (!config.MAIL_DOMAIN) throw notFound("This server doesn't receive email")
    if (on) {
      await requireMailbox(userId)
      const taken = new HttpError(409, "conflict", `${name}@${config.MAIL_DOMAIN} can't be used`)
      if (RESERVED.has(name)) throw taken
      const [mine] = await db
        .insert(mailAddresses)
        .values({ name, userId, active: true })
        .onConflictDoUpdate({
          target: mailAddresses.name,
          set: { active: true },
          setWhere: eq(mailAddresses.userId, userId),
        })
        .returning()
      if (!mine) throw taken
    } else {
      await db.update(mailAddresses).set({ active: false }).where(eq(mailAddresses.userId, userId))
    }
    state.publish([userId], { t: "account" })
    return mailSettings(ctx, userId)
  })
}

/**
 * Where email from outside comes in, one recipient at a time, from whatever receives it for the
 * domain. Anything but 200, 404 and 413 means "try again later".
 */
export async function outsideMail(app: FastifyInstance, ctx: Context) {
  const { db, state, limiter, config } = ctx
  const { MAIL_DOMAIN: domain, MAIL_SECRET: secret } = config
  if (!domain || !secret) return
  const expected = Buffer.from(sha256(`Bearer ${secret}`))

  app.removeAllContentTypeParsers()
  app.addContentTypeParser(
    "*",
    { parseAs: "buffer", bodyLimit: limits.mailBytes },
    (_request, body, done) => done(null, body),
  )
  app.addHook("onRequest", async (request) => {
    const given = Buffer.from(sha256(request.headers.authorization ?? ""))
    if (!timingSafeEqual(given, expected)) throw new HttpError(401, "unauthorized", "Wrong secret")
  })

  app.post("/mail/outside", async (request) => {
    const nobody = notFound("No such mailbox")
    const to = String(request.headers["x-mail-to"]).toLowerCase()
    const at = to.lastIndexOf("@")
    const name = username.safeParse(to.slice(0, at).split("+")[0])
    if (to.slice(at + 1) !== domain || !name.success) throw nobody
    const [person] = await db
      .select({ id: users.id })
      .from(mailAddresses)
      .innerJoin(users, eq(users.id, mailAddresses.userId))
      .where(
        and(
          eq(mailAddresses.name, name.data),
          mailAddresses.active,
          users.verified,
          isNull(users.suspendedAt),
        ),
      )
    if (!person) throw nobody
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      throw new HttpError(400, "bad_request", "The mail is empty")
    }
    limiter.hit("mail-outside", person.id, 300, 3600)
    const [waiting] = await db
      .select({ size: sum(blobs.size).mapWith(Number) })
      .from(mail)
      .innerJoin(blobs, eq(blobs.id, mail.blobId))
      .where(eq(mail.outsideFor, person.id))
    if ((waiting?.size ?? 0) + request.body.length > limits.outsideMailBytes) {
      throw new HttpError(503, "storage_full", "That mailbox is full")
    }
    const openers = await mailDevices(ctx, [person.id])
    if (openers.length === 0) throw new HttpError(503, "conflict", "That mailbox isn't ready yet")

    // The same email can come in twice, and gets the same id. Keyed, so the id says nothing.
    const digest = createHmac("sha256", secret).update(`${person.id}\n`).update(request.body)
    const id = digest
      .digest("hex")
      .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-8$3-8$4-$5")
    const sealed = await sealOutsideMail(id, request.body, openers)
    try {
      await storeBlob(
        ctx,
        Readable.from([Buffer.from(sealed.data)]),
        { ownerId: null, avatar: false },
        { allowed: MOST_BYTES, expected: sealed.data.length },
        async (tx, blobId) => {
          await tx.insert(mail).values({ id, blobId, outsideFor: person.id })
          await tx.insert(mailDeliveries).values(sealed.keys.map((key) => ({ ...key, mailId: id })))
        },
      )
    } catch (error) {
      // No room here isn't the sender's fault, so it must not be the final answer 413 is.
      if (error instanceof HttpError) throw new HttpError(503, error.code, error.message)
      if (!isUniqueViolation(error)) throw error
    }
    state.publish([person.id], { t: "mail" })
    return { ok: true }
  })
}
