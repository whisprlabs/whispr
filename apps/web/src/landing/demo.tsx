import { Lock } from "lucide-react"
import { useEffect, useState } from "react"
import { MessageRow } from "../app/message.tsx"
import { ConversationRow } from "../app/sidebar.tsx"
import { chat, club, messages, mika, work, you } from "../lib/example.ts"
import { clock } from "../lib/format.ts"
import { calm } from "../lib/preferences.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Glide, Speaking, useSeen } from "../ui/motion.tsx"

interface Sealed {
  id: string
  sender: string
  at: number
  plain: string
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
        plain: body,
        text: btoa(String.fromCharCode(...new Uint8Array(data))),
      }
    }),
  )
}

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const STEPS = 18
/** The words turn into what they are really sent as. */
function Sealing({ plain, text }: { plain: string; text: string }) {
  const [step, setStep] = useState(() => (calm() ? STEPS : 1))
  useEffect(() => {
    if (step >= STEPS) return
    const timer = setTimeout(() => setStep(step + 1), 38)
    return () => clearTimeout(timer)
  }, [step])
  if (step >= STEPS) return text
  return [...text]
    .map((letter, index) => {
      if (index < (step / STEPS) * text.length) return letter
      const kept = plain[index]
      return kept && (index * 7 + step * 5) % 11 > step / 2
        ? kept
        : GLYPHS[(letter.charCodeAt(0) * 31 + index + step * 17) % GLYPHS.length]
    })
    .join("")
}

/** When each message lands, in milliseconds. The person writing is shown writing. */
const ARRIVALS = [500, 1300, 2500, 3900, 5100]

export default function Demo() {
  const [server, setServer] = useState(false)
  const [sealed, setSealed] = useState<Sealed[]>([])
  const [box, seen] = useSeen<HTMLElement>(0.25)
  const [landed, setLanded] = useState(() => (calm() ? messages.length : 0))
  useEffect(() => void seal().then(setSealed), [])
  useEffect(() => {
    if (!seen || landed >= messages.length) return
    const wait = ARRIVALS[landed]! - (ARRIVALS[landed - 1] ?? 0)
    const timer = setTimeout(() => setLanded(landed + 1), wait)
    return () => clearTimeout(timer)
  }, [seen, landed])
  const writing = messages[landed]?.senderId === mika.id
  return (
    <figure ref={box}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Glide role="group" aria-label="Whose view to show" className="flex rounded-lg border p-1">
          {[false, true].map((side) => (
            <button
              key={String(side)}
              type="button"
              aria-pressed={server === side}
              onClick={() => {
                setServer(side)
                setLanded(messages.length)
              }}
              className="min-h-11 press rounded-md px-4 text-sm text-muted hover:text-text aria-pressed:text-text md:min-h-9"
            >
              {side ? "What the server gets" : "What you see"}
            </button>
          ))}
        </Glide>
        <figcaption className="text-sm text-muted">
          An example conversation, in the real app.
        </figcaption>
      </div>
      <div className="flex h-[34rem] overflow-hidden rounded-xl border bg-bg md:h-[29rem]">
        <div
          className={`hidden w-72 shrink-0 border-r p-2 ${server ? "" : "animate-enter md:block"}`}
          inert
        >
          <Glide highlight="rounded-lg bg-surface">
            {[chat, club, work].map((item) => (
              <ConversationRow
                key={item.id}
                conversation={
                  item === chat ? { ...chat, last: messages[Math.max(0, landed - 1)]! } : item
                }
                meId={you.id}
                open={item === chat}
                typing={item === chat && seen && writing ? [mika.id] : []}
                online={item === chat}
              />
            ))}
          </Glide>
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
                    <Lock className="size-3" aria-hidden="true" />
                    {seen && writing ? (
                      <span className="flex items-center gap-1.5 text-brand-text">
                        Typing <Speaking className="h-2.5" />
                      </span>
                    ) : (
                      "Online"
                    )}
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
                    <p className="mt-1 line-clamp-2 break-all">
                      <Sealing plain={row.plain} text={row.text} />
                    </p>
                  </div>
                ))
              : messages
                  .slice(0, landed)
                  .map((item, index) => (
                    <MessageRow
                      key={item.id}
                      conversation={chat}
                      message={item}
                      meId={you.id}
                      arriving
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
