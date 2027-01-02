import { z } from "zod"

export const PROTOCOL_VERSION = 1

/** The page address inside our installed apps. It can't belong to a website. */
export const APP_ORIGIN = "https://tauri.localhost"
/** Carries the session to an app, which has no cookies for the server. */
export const SESSION_HEADER = "x-whispr-session"

export const limits = {
  attachmentBytes: 25 * 1024 * 1024,
  avatarBytes: 256 * 1024,
  storageQuotaBytes: 1024 * 1024 * 1024,
  groupMembers: 100,
  devicesPerUser: 10,
  passkeysPerUser: 10,
  requestMessages: 3,
  bodyChars: 8000,
  retentionDays: 30,
  officialChars: 2000,
  mailRecipients: 20,
  mailFiles: 20,
  mailMarks: 500,
  subjectChars: 200,
  mailChars: 100_000,
  mailHtmlChars: 500_000,
  /** One mail with its files, sealed. */
  mailBytes: 25 * 1024 * 1024,
  /** The files in an email to the outside, which grow by a third on the way. */
  emailBytes: 18 * 1024 * 1024,
  /** Outside addresses one person can write to in a day. */
  emailsPerDay: 50,
  /** Email from outside that one person's devices haven't picked up yet. */
  outsideMailBytes: 100 * 1024 * 1024,
} as const
/** Messages from the server's staff come from the account with this name, once it has both badges. */
export const OFFICIAL_USERNAME = "whispr"

export const uuid = z.uuid()
/** Standard base64, bounded so that no field can carry an unbounded payload. */
export const base64 = (maxChars: number) => z.base64().min(1).max(maxChars)

export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,24}$/, "Use 3 to 24 letters, numbers or underscores")
export const password = z.string().min(10, "Use at least 10 characters").max(200)
export const displayName = z.string().trim().min(1).max(48)

export const audience = z.enum(["everyone", "contacts", "nobody"])
export const presenceAudience = z.enum(["contacts", "nobody"])
export type Audience = z.infer<typeof audience>

export const privacySettings = z.object({
  presence: presenceAudience,
  profile: audience,
  messages: audience,
  groupInvites: audience,
  readReceipts: z.boolean(),
  typing: z.boolean(),
  discoverable: z.boolean(),
})
export type PrivacySettings = z.infer<typeof privacySettings>

export const defaultPrivacy: PrivacySettings = {
  presence: "contacts",
  profile: "everyone",
  messages: "everyone",
  groupInvites: "contacts",
  readReceipts: true,
  typing: true,
  discoverable: true,
}

export type Role = "owner" | "admin" | "member"
export type ConversationKind = "dm" | "group" | "self"
export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "code_needed"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "username_taken"
  | "device_not_approved"
  | "epoch_conflict"
  | "roster_changed"
  | "not_accepting_messages"
  | "request_limit"
  | "quota_exceeded"
  | "storage_full"
  | "too_large"
  | "rate_limited"
  | "account_suspended"
  | "internal"
