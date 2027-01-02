import { z } from "zod"
import { base64, limits, uuid } from "./common.ts"
import type { PublicUser } from "./rest.ts"

/**
 * A mail on the wire is one sealed file, and for each device that gets it, the key to that file
 * sealed to that device. The server stores both and can open neither.
 */
export const mailKeyBody = z.object({ key: base64(100), signature: base64(200) })
export const mailRosterBody = z.object({
  userIds: z.array(uuid).min(1).max(limits.mailRecipients),
})
/** Comes before the sealed file, in the same request, so a mail is stored whole or not at all. */
export const mailEnvelope = z.object({
  id: uuid,
  /** Nobody, when it is a note to my own other devices. */
  to: z.array(uuid).max(limits.mailRecipients),
  keys: z
    .array(z.object({ deviceId: uuid, sealedKey: base64(300) }))
    .min(1)
    .max((limits.mailRecipients + 1) * limits.devicesPerUser),
})
export type MailEnvelope = z.infer<typeof mailEnvelope>
export const mailAddressBody = z.object({ on: z.boolean() })
export const emailAddress = z.email("That isn't an email address").max(254)
const messageId = z
  .string()
  .max(300)
  .regex(/^<[^<>\s]+>$/)
/** The same mail as a page. Whoever can't show it, or doesn't want to, has the text. */
const html = z.string().max(limits.mailHtmlChars).optional()
/** To normal addresses. The server can read this one, because it has to send it readable. */
export const emailBody = z.object({
  id: uuid,
  to: z.array(emailAddress).min(1).max(limits.mailRecipients),
  subject: z.string().max(limits.subjectChars),
  text: z.string().max(limits.mailChars),
  html,
  files: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        mime: z.string().max(120),
        data: z.base64(),
      }),
    )
    .max(limits.mailFiles),
  /** What it answers, oldest first. */
  answers: z.array(messageId).max(50),
})
export type EmailBody = z.infer<typeof emailBody>

const from = z.object({ userId: uuid, deviceId: uuid })
/** In the order their bytes follow. */
const files = z
  .array(
    z.object({
      name: z.string().min(1).max(200),
      mime: z.string().max(120),
      size: z.int().min(0),
    }),
  )
  .max(limits.mailFiles)
/** What is inside, signed by the sending device. The server never sees this. */
export const mailContent = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("mail"),
    from,
    to: z
      .array(z.object({ id: uuid, username: z.string().max(24), displayName: z.string().max(48) }))
      .min(1)
      .max(limits.mailRecipients),
    /** The id of the first mail in the thread, which for a new thread is this one. */
    thread: uuid,
    subject: z.string().max(limits.subjectChars),
    text: z.string().max(limits.mailChars),
    html,
    files,
  }),
  /** My other devices' copy of an email I sent outside. Only honoured from myself. */
  z.object({
    t: z.literal("email"),
    from,
    id: uuid,
    at: z.number(),
    to: z.array(emailAddress).min(1).max(limits.mailRecipients),
    thread: uuid,
    messageId,
    subject: z.string().max(limits.subjectChars),
    text: z.string().max(limits.mailChars),
    html,
    files,
  }),
  /** One of my devices tells the others what I read or deleted. Only honoured from myself. */
  z.object({
    t: z.literal("mark"),
    from,
    ids: z.array(uuid).min(1).max(limits.mailMarks),
    as: z.enum(["read", "unread", "deleted"]),
  }),
])
export type MailContent = z.infer<typeof mailContent>

export interface MailDevice {
  id: string
  userId: string
  signatureKey: string
  mailKey: string
  mailKeySignature: string
}
export interface MailRoster {
  users: PublicUser[]
  /** Everyone's devices and my own. */
  devices: MailDevice[]
}
export interface WaitingMail {
  id: string
  sealedKey: string
  at: string
  /** Null for email from outside, which no device signed. */
  from: { user: PublicUser | null; deviceId: string; signatureKey: string } | null
}
/** Null on servers that don't receive email. */
export type MailSettings = {
  domain: string
  addresses: string[]
  /** Whether it can write to normal addresses too. */
  sends: boolean
  /** The address that shows only mail, if there is one. */
  site: string | null
} | null
