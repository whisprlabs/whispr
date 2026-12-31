import type { Attachment, ConversationDetail } from "@whispr/protocol"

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
  connection: "connecting" | "online" | "offline"
  /** Another of my devices sent its history here. */
  "history-arrived": { added: number; missing: number }
  /** The device I sent my history to has it. */
  "history-moved": { added: number; missing: number }
  "signed-out": undefined
  problem: string
}
