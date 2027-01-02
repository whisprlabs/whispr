import type { Attachment, ConversationDetail, PublicUser } from "@whispr/protocol"

export type MessageStatus = "sending" | "retrying" | "sent" | "failed"

export type Notice =
  | { type: "added" | "removed" | "left"; userIds: string[]; by?: string }
  | { type: "renamed"; name: string; by: string }
  | { type: "timer"; expiresIn: number | null; by: string }
  | { type: "keys-changed"; userId: string }
  | { type: "unreadable" }
  | { type: "history-gap" }

export interface LocalMessage {
  id: string
  conversationId: string
  /** Sort position: the server sequence once known, far in the future until then. */
  order: number
  seq: number | null
  senderId: string
  at: number
  kind: "text" | "file" | "notice"
  body: string
  file?: Attachment | undefined
  notice?: Notice
  replyTo?: string | undefined
  forwarded?: boolean | undefined
  editedAt?: number
  deleted?: boolean
  pinned?: boolean
  reactions: Record<string, string[]>
  expiresAt: number | null
  status: MessageStatus
  error?: string | undefined
}

export interface ConversationSettings {
  name: string
  description: string
  expiresIn: number | null
  pinned: boolean
  archived: boolean
  muted: boolean
  draft: string
}

export interface Conversation {
  id: string
  detail: ConversationDetail
  settings: ConversationSettings
  last: LocalMessage | null
  unread: number
  /** This device holds the group keys and can send. */
  ready: boolean
  /** We are no longer a member. History stays on this device. */
  left: boolean
}

export interface MailPerson {
  /** Only people on Whispr have one. */
  id?: string
  name: string
  /** A username, or an email address when they aren't on Whispr. */
  address: string
}
export interface Mail {
  id: string
  /** The id of the first mail in it. */
  thread: string
  from: MailPerson
  to: MailPerson[]
  /** I sent it, from any of my devices. */
  mine: boolean
  /** Ordinary email. It was readable until the server sealed it, and its sender isn't proven. */
  outside: boolean
  subject: string
  text: string
  /** The same as a page, as its sender wrote it. Nothing in it can be trusted. */
  html?: string | undefined
  at: number
  read: boolean
  /** `cid` is what the page calls a picture that came with it. */
  files: { id: string; name: string; mime: string; size: number; cid?: string | undefined }[]
  /** How later email from outside refers to this one. */
  messageId?: string | undefined
  /** Where its sender wants answers, when that isn't the address it came from. */
  replyTo?: string | undefined
}
export interface MailDraft {
  to: PublicUser[]
  /** Addresses outside Whispr. */
  emails?: string[]
  subject: string
  text: string
  /** The text is HTML. */
  html?: boolean
}

export type ClientEventMap = {
  /** Something in the conversation list changed. */
  conversations: undefined
  messages: { conversationId: string; changed: LocalMessage[]; removed: string[] }
  incoming: { conversation: Conversation; message: LocalMessage }
  typing: { conversationId: string; userId: string }
  presence: { userId: string; online: boolean }
  account: undefined
  contacts: undefined
  official: undefined
  /** Mail was added, changed or removed. */
  mail: undefined
  "mail-arrived": Mail
  connection: "connecting" | "online" | "offline"
  /** Another of my devices sent its history here. */
  "history-arrived": { added: number; missing: number }
  /** The device I sent my history to has it. */
  "history-moved": { added: number; missing: number }
  "signed-out": undefined
  problem: string
}
