import { z } from "zod"
import {
  base64,
  displayName,
  limits,
  password,
  privacySettings,
  username,
  uuid,
  type ConversationKind,
  type PrivacySettings,
  type Role,
} from "./common.ts"
import { emailAddress, type MailSettings } from "./mail.ts"

const keyPackages = z.array(base64(8_000)).min(1).max(100)
export const newDevice = z.object({
  id: uuid,
  name: z.string().trim().min(1).max(60),
  signatureKey: base64(100),
  keyPackages,
  lastResort: base64(8_000),
})
export type NewDevice = z.infer<typeof newDevice>

export const registerBody = z.object({ username, displayName, password, device: newDevice })
/** Six digits from an authenticator app. Many of them show a space in the middle. */
const code = z
  .string()
  .transform((text) => text.replaceAll(/\s/g, ""))
  .pipe(z.string().regex(/^\d{6}$/, "Enter the six digits from your authenticator app"))
export const loginBody = z.object({
  username,
  password: z.string().min(1).max(200),
  /** Only for accounts with two-step sign-in. Without it they answer `code_needed`. */
  code: code.optional(),
  device: newDevice,
})
export const recoverBody = z.object({
  username,
  code: z.string().trim().min(8).max(64),
  newPassword: password,
  device: newDevice,
})
const emailCode = z
  .string()
  .transform((text) => text.replaceAll(/\s/g, ""))
  .pipe(z.string().regex(/^\d{8}$/, "Enter the eight digits from the email"))
export const recoverCodeBody = z.object({ username, email: emailAddress })
export const recoverByEmailBody = z.object({
  username,
  emailCode,
  newPassword: password,
  /** From the authenticator app, for accounts with two-step sign-in. */
  code: code.optional(),
  device: newDevice,
})
export const passwordConfirmBody = z.object({ password: z.string().min(1).max(200) })
export const recoveryEmailBody = passwordConfirmBody.extend({ email: emailAddress })
export const emailCodeBody = z.object({ emailCode })
export const changePasswordBody = passwordConfirmBody.extend({ newPassword: password })
export const twoStepBody = passwordConfirmBody.extend({
  /** Made on the device: 160 bits in base32. */
  secret: z.string().regex(/^[A-Z2-7]{32}$/),
  code,
})

const base64url = z.base64url().min(1).max(20_000)
const passkey = { id: base64url, rawId: base64url, type: z.literal("public-key") }
const newPasskey = z.object({
  ...passkey,
  response: z.object({ clientDataJSON: base64url, attestationObject: base64url }),
})
const usedPasskey = z.object({
  ...passkey,
  response: z.object({
    clientDataJSON: base64url,
    authenticatorData: base64url,
    signature: base64url,
  }),
})
export type NewPasskey = z.infer<typeof newPasskey>
export type UsedPasskey = z.infer<typeof usedPasskey>
export const addPasskeyBody = z.object({
  name: z.string().trim().min(1).max(60),
  passkey: newPasskey,
})
export const passkeyLoginBody = z.object({ passkey: usedPasskey, device: newDevice })

export const profileBody = z
  .object({
    username,
    displayName,
    bio: z.string().trim().max(280),
    pronouns: z.string().trim().max(24),
    statusText: z.string().trim().max(80),
    avatarId: uuid.nullable(),
    privacy: privacySettings.partial(),
  })
  .partial()
export type ProfileBody = z.infer<typeof profileBody>

export const keyPackagesBody = z.object({ keyPackages, lastResort: base64(8_000) })
export const lookupQuery = z.object({ username })
export const idParams = z.object({ id: uuid })
export const memberParams = z.object({ id: uuid, userId: uuid })

export const createConversationBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("dm"), userId: uuid }),
  z.object({ kind: z.literal("self") }),
  z.object({
    kind: z.literal("group"),
    userIds: z
      .array(uuid)
      .min(1)
      .max(limits.groupMembers - 1),
  }),
])
export type CreateConversationBody = z.infer<typeof createConversationBody>

export const updateConversationBody = z.object({ announceOnly: z.boolean() })
export const addMembersBody = z.object({ userIds: z.array(uuid).min(1).max(50) })
export const updateMemberBody = z.object({ role: z.enum(["admin", "member"]) })

export const sendBody = z.object({
  clientId: uuid,
  generation: z.int().min(0),
  epoch: z.int().min(0),
  ciphertext: base64(96_000),
})
export const commitBody = z.object({
  clientId: uuid,
  /** Set when this commit founds a fresh MLS group because no live device holds the old one. */
  found: z.boolean(),
  generation: z.int().min(0),
  epoch: z.int().min(0),
  commit: base64(1_400_000),
  welcome: base64(1_400_000).nullable(),
  added: z.array(uuid).max(limits.groupMembers * limits.devicesPerUser),
  removed: z.array(uuid).max(limits.groupMembers * limits.devicesPerUser),
})
export const messagesQuery = z.object({
  after: z.coerce.number().int().min(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
})
export const claimBody = z.object({ deviceIds: z.array(uuid).min(1).max(200) })
export const readBody = z.object({ seq: z.int().min(0) })
export const blobQuery = z.object({ conversationId: uuid.optional() })

export const reportBody = z.object({
  userId: uuid,
  reason: z.enum(["spam", "harassment", "illegal", "impersonation", "other"]),
  details: z.string().trim().max(1000),
  /** Plaintext the reporter chose to disclose. Nothing is attached automatically. */
  messages: z
    .array(z.object({ body: z.string().max(limits.bodyChars), at: z.iso.datetime() }))
    .max(20),
})
export type ReportBody = z.infer<typeof reportBody>

const auditReason = z.string().trim().min(1, "Give a reason").max(500)
export const resolveReportBody = z.object({
  action: z.enum(["dismiss", "suspend"]),
  note: auditReason,
})
export const suspendBody = z.object({ suspended: z.boolean(), reason: auditReason })
export const moderateBody = z
  .discriminatedUnion("action", [
    z.object({
      action: z.literal("reset"),
      field: z.enum(["displayName", "avatar", "description"]),
    }),
    z.object({ action: z.literal("badges"), verified: z.boolean(), staff: z.boolean() }),
    z.object({
      action: z.literal("message"),
      body: z.string().trim().min(1).max(limits.officialChars),
    }),
  ])
  .and(z.object({ reason: auditReason }))
export type ModerateBody = z.infer<typeof moderateBody>

// ---- responses ----

export interface PublicUser {
  id: string
  username: string
  displayName: string
  bio: string
  pronouns: string
  statusText: string
  avatarId: string | null
  verified: boolean
  staff: boolean
}
export interface Device {
  id: string
  name: string
  signatureKey: string
  approved: boolean
  current: boolean
  createdAt: string
  lastSeenDay: string
}
export interface Passkey {
  id: string
  name: string
  /** The web address it works on. */
  site: string
  createdAt: string
}
export interface Me extends PublicUser {
  privacy: PrivacySettings
  role: "user" | "admin"
  deviceId: string
  deviceApproved: boolean
  recoveryCodesLeft: number
  twoStep: boolean
  /** Whether there is one, which is all the server can say. Null if it can't send email. */
  recoveryEmail: boolean | null
  mail: MailSettings
}
export interface AuthResult {
  me: Me
  /** Shown once, at registration only. */
  recoveryCodes?: string[]
}
export interface RosterDevice {
  id: string
  userId: string
  signatureKey: string
  /** Holds usable keys for the current group. */
  live: boolean
}
export interface Member {
  user: PublicUser
  role: Role
  /** `request` means the person has not accepted this DM yet. */
  state: "active" | "request"
  readSeq: number
  deliveredSeq: number
}
export interface ConversationDetail {
  id: string
  kind: ConversationKind
  generation: number
  epoch: number
  lastSeq: number
  announceOnly: boolean
  createdAt: string
  members: Member[]
  devices: RosterDevice[]
}
export interface WireMessage {
  seq: number
  kind: "app" | "commit"
  senderId: string | null
  senderDeviceId: string | null
  clientId: string
  generation: number
  epoch: number
  ciphertext: string
  at: string
}
export interface MessagePage {
  /** Contiguous from the requested cursor. A hole means the server no longer holds them. */
  messages: WireMessage[]
  lastSeq: number
}
export interface WelcomeEnvelope {
  id: string
  conversationId: string
  generation: number
  seq: number
  welcome: string
}
export interface ClaimedKeyPackage {
  deviceId: string
  keyPackage: string
}
export interface SendResult {
  seq: number
  at: string
}
export interface Contact {
  user: PublicUser
  online: boolean
}
export interface ReportView {
  id: string
  reporter: PublicUser | null
  reported: PublicUser | null
  reason: string
  details: string
  messages: { body: string; at: string }[]
  createdAt: string
  resolvedAt: string | null
  resolution: string | null
}
export interface AdminOverview {
  users: number
  suspended: number
  openReports: number
  pendingMessages: number
  storedBytes: number
  connections: number
  uptimeSeconds: number
}
/** Everything an admin sees about one account. Who they talk to is left out on purpose. */
export interface AccountView {
  user: PublicUser
  role: string
  suspended: boolean
  createdDay: string
  devices: number
  storedBytes: number
  reports: number
  officialMessages: number
}
export interface OfficialInbox {
  from: PublicUser | null
  messages: { id: string; body: string; at: string; read: boolean }[]
}
export interface AuditEntry {
  id: string
  admin: string
  action: string
  target: string
  note: string
  at: string
}
export interface ApiErrorBody {
  error: { code: string; message: string }
}
