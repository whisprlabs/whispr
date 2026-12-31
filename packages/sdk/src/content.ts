import type { Content } from "@whispr/protocol"
import type {
  Conversation,
  ConversationSettings,
  LocalMessage,
  MessageStatus,
  Notice,
} from "./types.ts"

/** What people send each other. The rest is between my own devices. */
export type ChatContent = Exclude<Content, { t: "history" | "moved" }>

export interface Incoming {
  conversation: Conversation
  /** Proven by the MLS signature, never taken from the server. */
  senderId: string
  at: number
  seq: number | null
  order: number
  status: MessageStatus
  noticeId: string
}

export const notice = (
  id: string,
  conversationId: string,
  order: number,
  at: number,
  value: Notice,
): LocalMessage => ({
  id,
  conversationId,
  order,
  seq: null,
  senderId: "",
  at,
  kind: "notice",
  body: "",
  notice: value,
  reactions: {},
  expiresAt: null,
  status: "sent",
})

/**
 * Turns decrypted content into local changes. Every permission is checked again here, because the
 * server cannot see what a message does and so cannot enforce it.
 */
export async function applyContent(
  incoming: Incoming,
  content: ChatContent,
  find: (id: string) => Promise<LocalMessage | undefined>,
): Promise<{ changed: LocalMessage[]; settings?: ConversationSettings }> {
  const { conversation, senderId, at, seq, order, status } = incoming
  const nothing = { changed: [] }
  const role = conversation.detail.members.find((member) => member.user.id === senderId)?.role
  const isGroup = conversation.detail.kind === "group"
  const isAdmin = role === "owner" || role === "admin"

  if (content.t === "text" || content.t === "file") {
    // An id can only be used once, so nobody can overwrite somebody else's message.
    if (await find(content.id)) return nothing
    return {
      changed: [
        {
          id: content.id,
          conversationId: conversation.id,
          order,
          seq,
          senderId,
          at,
          kind: content.t,
          body: content.body,
          file: content.t === "file" ? content.file : undefined,
          replyTo: content.replyTo,
          forwarded: content.forwarded,
          reactions: {},
          expiresAt: content.expiresIn === null ? null : Date.now() + content.expiresIn * 1000,
          status,
        },
      ],
    }
  }

  if (content.t === "meta") {
    const { name, description, expiresIn } = content
    const { settings } = conversation
    // A newcomer has no name yet and accepts it from whoever added them. Later changes need rights.
    if (isGroup && !isAdmin && settings.name) return nothing
    const next = isGroup
      ? { ...settings, name, description, expiresIn }
      : { ...settings, expiresIn }
    const notes: Notice[] = []
    if (isGroup && settings.name && name !== settings.name) {
      notes.push({ type: "renamed", name, by: senderId })
    }
    if (expiresIn !== settings.expiresIn) notes.push({ type: "timer", expiresIn, by: senderId })
    const changed = notes.map((value, index) =>
      notice(`${incoming.noticeId}${index || ""}`, conversation.id, order, at, value),
    )
    return { changed, settings: next }
  }

  const target = await find(content.target)
  if (!target || target.conversationId !== conversation.id || target.kind === "notice") {
    return nothing
  }
  const own = target.senderId === senderId
  switch (content.t) {
    case "edit":
      if (!own || target.deleted) return nothing
      return { changed: [{ ...target, body: content.body, editedAt: at }] }
    case "delete":
      if (!own && !(isGroup && isAdmin)) return nothing
      return {
        changed: [
          { ...target, deleted: true, body: "", file: undefined, reactions: {}, pinned: false },
        ],
      }
    case "react": {
      if (target.deleted) return nothing
      const others = (target.reactions[content.emoji] ?? []).filter((id) => id !== senderId)
      const people = content.on ? [...others, senderId] : others
      const { [content.emoji]: _previous, ...rest } = target.reactions
      const reactions = people.length > 0 ? { ...rest, [content.emoji]: people } : rest
      return { changed: [{ ...target, reactions }] }
    }
    case "pin":
      if (isGroup && !isAdmin) return nothing
      return { changed: [{ ...target, pinned: content.on }] }
  }
}
