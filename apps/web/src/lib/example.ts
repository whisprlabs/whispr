import type { ConversationDetail, PublicUser } from "@whispr/protocol"
import type { Conversation, LocalMessage } from "@whispr/sdk"

const person = (id: string, displayName: string): PublicUser => ({
  id,
  username: displayName.toLowerCase(),
  displayName,
  bio: "",
  pronouns: "",
  statusText: "",
  avatarId: null,
  verified: false,
  staff: false,
})
export const you = person("5b0e41c7", "You")
export const mika = person("c93fa2d8", "Mika")
const ren = person("77d1e05a", "Ren")
const today = (hour: number, minute: number) => new Date().setHours(hour, minute, 0, 0)

function conversation(id: string, others: PublicUser[], name = "", unread = 0): Conversation {
  const detail: ConversationDetail = {
    id,
    kind: name ? "group" : "dm",
    generation: 1,
    epoch: 4,
    lastSeq: 9,
    announceOnly: false,
    createdAt: new Date(today(9, 0)).toISOString(),
    devices: [],
    members: [you, ...others].map((user) => ({
      user,
      role: "member",
      state: "active",
      readSeq: 9,
      deliveredSeq: 9,
    })),
  }
  const settings = {
    name,
    description: "",
    expiresIn: null,
    pinned: false,
    archived: false,
    muted: false,
    draft: "",
  }
  return { id, detail, settings, last: null, unread, ready: true, left: false }
}
const message = (
  conversationId: string,
  seq: number,
  sender: PublicUser,
  at: number,
  body: string,
  more: Partial<LocalMessage> = {},
): LocalMessage => ({
  id: `${conversationId}-${seq}`,
  conversationId,
  order: seq,
  seq,
  senderId: sender.id,
  at,
  kind: "text",
  body,
  reactions: {},
  expiresAt: null,
  status: "sent",
  ...more,
})

export const chat = conversation("mika", [mika])
export const messages = [
  message("mika", 4, mika, today(18, 2), "are you still up for saturday?"),
  message("mika", 5, mika, today(18, 2), "I found a place that does the *good* dumplings"),
  message("mika", 6, you, today(18, 5), "yes!! what time", { reactions: { "🎉": [mika.id] } }),
  message("mika", 7, mika, today(18, 6), "7ish? I'll bring the photos from the lake"),
  message("mika", 8, you, today(18, 7), "perfect. don't tell Ren yet, it's a surprise", {
    replyTo: "mika-7",
  }),
]
chat.last = messages.at(-1)!
export const club = conversation("club", [ren, mika], "Film club", 2)
club.last = message("club", 3, ren, today(17, 40), "ok but whose turn is it to pick")
export const work = conversation("ren", [ren])
work.last = message("ren", 2, you, today(12, 15), "sent you the notes")
