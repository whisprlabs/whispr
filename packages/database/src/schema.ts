import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

const now = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow()
const id = () => uuid("id").primaryKey().defaultRandom()

export const users = pgTable("users", {
  id: id(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  bio: text("bio").notNull().default(""),
  pronouns: text("pronouns").notNull().default(""),
  statusText: text("status_text").notNull().default(""),
  avatarId: uuid("avatar_id"),
  passwordHash: text("password_hash").notNull(),
  /** Shared with the person's authenticator app, in base32. Set while two-step sign-in is on. */
  totpSecret: text("totp_secret"),
  /** When the last accepted code was from, in steps of 30 seconds, so none works twice. */
  totpStep: integer("totp_step"),
  /** A keyed fingerprint of an address, never the address. The key isn't in the database. */
  recoveryEmail: text("recovery_email"),
  privacy: jsonb("privacy").notNull(),
  role: text("role", { enum: ["user", "admin"] })
    .notNull()
    .default("user"),
  /** Shown next to the name. Only admins set these, and they give no rights of their own. */
  verified: boolean("verified").notNull().default(false),
  staff: boolean("staff").notNull().default(false),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  createdDay: date("created_day").notNull().defaultNow(),
})

export const devices = pgTable(
  "devices",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    signatureKey: text("signature_key").notNull().unique(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: now("created_at"),
    lastSeenDay: date("last_seen_day").notNull().defaultNow(),
    /** What mail for this device is sealed to, signed by `signatureKey`. */
    mailKey: text("mail_key"),
    mailKeySignature: text("mail_key_signature"),
  },
  (t) => [index("devices_user").on(t.userId)],
)

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_device").on(t.deviceId)],
)

export const recoveryCodes = pgTable("recovery_codes", {
  codeHash: text("code_hash").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
})

/** Codes on their way to someone's email. Like the address, only kept as keyed fingerprints. */
export const emailCodes = pgTable(
  "email_codes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: text("purpose", { enum: ["add", "recover"] }).notNull(),
    fingerprint: text("fingerprint").notNull(),
    codeHash: text("code_hash").notNull(),
    tries: integer("tries").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.purpose] })],
)

export const passkeys = pgTable(
  "passkeys",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull().unique(),
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    name: text("name").notNull(),
    /** The web address it was made on. Browsers won't use it anywhere else. */
    site: text("site").notNull(),
    createdAt: now("created_at"),
  },
  (t) => [index("passkeys_user").on(t.userId)],
)

export const passkeyChallenges = pgTable("passkey_challenges", {
  challenge: text("challenge").primaryKey(),
  /** Empty while signing in, when nobody knows yet who it is. */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
})

export const keyPackages = pgTable(
  "key_packages",
  {
    id: id(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    data: text("data").notNull(),
    lastResort: boolean("last_resort").notNull().default(false),
    createdAt: now("created_at"),
  },
  (t) => [index("key_packages_device").on(t.deviceId, t.lastResort)],
)

export const contacts = pgTable(
  "contacts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.contactId] })],
)

export const blocks = pgTable(
  "blocks",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.blockedId] })],
)

export const conversations = pgTable("conversations", {
  id: id(),
  kind: text("kind", { enum: ["dm", "group", "self"] }).notNull(),
  /** Both user ids sorted, so two people can only ever share one DM. */
  pairKey: text("pair_key").unique(),
  generation: integer("generation").notNull().default(0),
  epoch: integer("epoch").notNull().default(0),
  lastSeq: bigint("last_seq", { mode: "number" }).notNull().default(0),
  announceOnly: boolean("announce_only").notNull().default(false),
  createdAt: now("created_at"),
})

export const members = pgTable(
  "members",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "admin", "member"] }).notNull(),
    state: text("state", { enum: ["active", "request"] }).notNull(),
    readSeq: bigint("read_seq", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.userId] }),
    index("members_user").on(t.userId),
  ],
)

export const conversationDevices = pgTable(
  "conversation_devices",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    joinedSeq: bigint("joined_seq", { mode: "number" }).notNull(),
    deliveredSeq: bigint("delivered_seq", { mode: "number" }).notNull(),
    /** The device lost its group state and asked to be removed and added again. */
    stale: boolean("stale").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.deviceId] }),
    index("conversation_devices_device").on(t.deviceId),
  ],
)

export const messages = pgTable(
  "messages",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    seq: bigint("seq", { mode: "number" }).notNull(),
    kind: text("kind", { enum: ["app", "commit"] }).notNull(),
    senderId: uuid("sender_id").references(() => users.id, { onDelete: "set null" }),
    senderDeviceId: uuid("sender_device_id").references(() => devices.id, { onDelete: "set null" }),
    clientId: uuid("client_id").notNull(),
    generation: integer("generation").notNull(),
    epoch: integer("epoch").notNull(),
    ciphertext: text("ciphertext").notNull(),
    at: now("at"),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.seq] }),
    uniqueIndex("messages_idempotency").on(t.senderDeviceId, t.clientId),
    index("messages_at").on(t.at),
  ],
)

export const welcomes = pgTable(
  "welcomes",
  {
    id: id(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    generation: integer("generation").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    welcome: text("welcome").notNull(),
    at: now("at"),
  },
  (t) => [index("welcomes_device").on(t.deviceId)],
)

export const blobs = pgTable(
  "blobs",
  {
    id: id(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** Null for avatars, which are public profile images rather than ciphertext. */
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    avatar: boolean("avatar").notNull(),
    size: integer("size").notNull(),
    at: now("at"),
  },
  (t) => [index("blobs_owner").on(t.ownerId), index("blobs_at").on(t.at)],
)

export const mail = pgTable(
  "mail",
  {
    id: uuid("id").primaryKey(),
    blobId: uuid("blob_id")
      .notNull()
      .references(() => blobs.id, { onDelete: "cascade" }),
    senderId: uuid("sender_id").references(() => users.id, { onDelete: "set null" }),
    /** Copied, because mail can wait longer than the device that signed it exists. */
    senderDeviceId: uuid("sender_device_id"),
    senderKey: text("sender_key"),
    /** Who it is for, when it came from outside. Otherwise it has a sender. */
    outsideFor: uuid("outside_for").references(() => users.id, { onDelete: "cascade" }),
    at: now("at"),
  },
  (t) => [index("mail_blob").on(t.blobId), index("mail_outside_for").on(t.outsideFor)],
)

/** One row for each device that still has to pick a mail up. The mail goes with the last one. */
export const mailDeliveries = pgTable(
  "mail_deliveries",
  {
    mailId: uuid("mail_id")
      .notNull()
      .references(() => mail.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    sealedKey: text("sealed_key").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mailId, t.deviceId] }),
    index("mail_deliveries_device").on(t.deviceId),
  ],
)

/**
 * An address belongs to its first owner for good, even after they rename or delete their account.
 * Otherwise the next person with that name would get their password resets.
 */
export const mailAddresses = pgTable(
  "mail_addresses",
  {
    name: text("name").primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    active: boolean("active").notNull(),
  },
  (t) => [index("mail_addresses_user").on(t.userId)],
)

export const reports = pgTable(
  "reports",
  {
    id: id(),
    reporterId: uuid("reporter_id").references(() => users.id, { onDelete: "set null" }),
    reportedId: uuid("reported_id").references(() => users.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    details: text("details").notNull(),
    messages: jsonb("messages").notNull(),
    createdAt: now("created_at"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolution: text("resolution"),
  },
  (t) => [
    index("reports_open")
      .on(t.createdAt)
      .where(sql`resolved_at is null`),
  ],
)

/** Written by an admin, readable by the server, and never part of an encrypted conversation. */
export const officialMessages = pgTable(
  "official_messages",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    at: now("at"),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [index("official_messages_user").on(t.userId)],
)

export const auditLog = pgTable("audit_log", {
  id: id(),
  admin: text("admin").notNull(),
  action: text("action").notNull(),
  target: text("target").notNull(),
  note: text("note").notNull(),
  at: now("at"),
})
