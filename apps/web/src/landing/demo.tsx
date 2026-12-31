import type { ConversationDetail, PublicUser } from "@whispr/protocol"
import type { Conversation, LocalMessage } from "@whispr/sdk"
import { Lock } from "lucide-react"
import { useEffect, useState } from "react"
import { MessageRow } from "../app/message.tsx"
import { ConversationRow } from "../app/sidebar.tsx"
import { clock } from "../lib/format.ts"
import { Avatar } from "../ui/avatar.tsx"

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
const you = person("5b0e41c7", "You")
const mika = person("c93fa2d8", "Mika")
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

const chat = conversation("mika", [mika])
const messages = [
  message("mika", 4, mika, today(18, 2), "are you still up for saturday?"),
  message("mika", 5, mika, today(18, 2), "I found a place that does the *good* dumplings"),
  message("mika", 6, you, today(18, 5), "yes!! what time", { reactions: { "🎉": [mika.id] } }),
  message("mika", 7, mika, today(18, 6), "7ish? I'll bring the photos from the lake"),
  message("mika", 8, you, today(18, 7), "perfect. don't tell Ren yet, it's a surprise", {
    replyTo: "mika-7",
  }),
]
chat.last = messages.at(-1)!
const club = conversation("club", [ren, mika], "Film club", 2)
club.last = message("club", 3, ren, today(17, 40), "ok but whose turn is it to pick")
const work = conversation("ren", [ren])
work.last = message("ren", 2, you, today(12, 15), "sent you the notes")

interface Sealed {
  id: string
  sender: string
  at: number
  text: string
}
/** Encrypts the example for real, so the other side of the switch isn't a drawing of ciphertext. */
async function seal(): Promise<Sealed[]> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, false, ["encrypt"])
  return Promise.all(
    messages.map(async ({ id, senderId, at, body }) => {
      const padded = new Uint8Array(96)
      padded.set(new TextEncoder().encode(body))
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, padded)
      return {
        id,
        sender: senderId,
        at,
        text: btoa(String.fromCharCode(...new Uint8Array(data))),
      }
    }),
  )
}

export default function Demo() {
  const [server, setServer] = useState(false)
  const [sealed, setSealed] = useState<Sealed[]>([])
  useEffect(() => void seal().then(setSealed), [])
  return (
    <figure>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Whose view to show" className="flex rounded-lg border p-1">
          {[false, true].map((side) => (
            <button
              key={String(side)}
              type="button"
              aria-pressed={server === side}
              onClick={() => setServer(side)}
              className="min-h-11 rounded-md px-4 text-sm text-muted hover:text-text aria-pressed:bg-raised aria-pressed:text-text md:min-h-9"
            >
              {side ? "What the server gets" : "What you see"}
            </button>
          ))}
        </div>
        <figcaption className="text-sm text-muted">
          An example conversation, in the real app.
        </figcaption>
      </div>
      <div className="flex h-[31rem] overflow-hidden md:h-[27rem] rounded-xl border bg-bg">
        <div className={`hidden w-72 shrink-0 border-r py-2 ${server ? "" : "md:block"}`} inert>
          {[chat, club, work].map((item) => (
            <ConversationRow
              key={item.id}
              conversation={item}
              meId={you.id}
              open={item === chat}
              typing={[]}
              online={item === chat}
            />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-14 shrink-0 items-center gap-3 border-b px-5">
            {server ? (
              <p className="font-mono text-sm text-muted">conversation 0e6d…a41b</p>
            ) : (
              <>
                <Avatar user={mika} online size="size-9 text-xs" />
                <div>
                  <p className="text-sm font-semibold">Mika</p>
                  <p className="flex items-center gap-1.5 text-xs text-muted">
                    <Lock className="size-3" aria-hidden="true" /> Online
                  </p>
                </div>
              </>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden pb-4">
            {server
              ? sealed.map((row) => (
                  <div
                    key={row.id}
                    className="border-t px-5 py-2.5 font-mono text-xs first:border-t-0"
                  >
                    <p className="text-muted">
                      from {row.sender}, {clock(row.at)}, {row.text.length} characters
                    </p>
                    <p className="mt-1 line-clamp-2 break-all">{row.text}</p>
                  </div>
                ))
              : messages.map((item, index) => (
                  <MessageRow
                    key={item.id}
                    conversation={chat}
                    message={item}
                    meId={you.id}
                    first={messages[index - 1]?.senderId !== item.senderId}
                    replied={messages.find((m) => m.id === item.replyTo)}
                  />
                ))}
          </div>
        </div>
      </div>
    </figure>
  )
}
