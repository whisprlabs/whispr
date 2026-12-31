import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, LockOpen } from "lucide-react"
import { useEffect, useRef } from "react"
import { Link, useMatch, useNavigate } from "react-router"
import { attempt, client, messageOf } from "../lib/client.ts"
import { clock, dayLabel, relative, sameDay } from "../lib/format.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Name } from "../ui/badges.tsx"
import { ErrorNote, IconButton, Spinner } from "../ui/kit.tsx"

/** shortcut: read from the server each time, so these need a connection. Store them if people miss that. */
export const useOfficial = () =>
  useQuery({ queryKey: ["official"], queryFn: () => client.api.official() })

const NOBODY = { displayName: "Whispr", avatarId: null }

export function OfficialRow() {
  const { data } = useOfficial()
  const open = useMatch("/official")
  const last = data?.messages.at(-1)
  if (!last) return null
  const sender = data!.from ?? NOBODY
  const unread = data!.messages.filter((message) => !message.read).length
  return (
    <Link
      to="/official"
      aria-current={open ? "page" : undefined}
      className="flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface/60"
    >
      <Avatar user={sender} size="size-11 text-sm" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <Name user={sender} className={`text-sm ${unread ? "font-semibold" : "font-medium"}`} />
          <time className="shrink-0 text-xs text-muted">{relative(Date.parse(last.at))}</time>
        </span>
        <span className="mt-0.5 flex items-center gap-2 text-[0.8125rem] text-muted">
          <span className={`min-w-0 flex-1 truncate ${unread ? "text-text" : ""}`}>
            {last.body}
          </span>
          {unread > 0 && (
            <span className="min-w-5 shrink-0 rounded-full animate-bump bg-brand px-1.5 text-center text-xs leading-5 font-medium text-on-brand">
              {unread}
              <span className="sr-only"> unread</span>
            </span>
          )}
        </span>
      </span>
    </Link>
  )
}

export function Official() {
  const navigate = useNavigate()
  const { data, error, refetch } = useOfficial()
  const end = useRef<HTMLDivElement>(null)
  const messages = data?.messages ?? []
  const unread = messages.some((message) => !message.read)
  const sender = data?.from ?? NOBODY

  useEffect(() => {
    if (unread) void attempt(() => client.api.readOfficial())
  }, [unread])
  useEffect(() => {
    // Newer browsers return a promise here, which React would take for a cleanup function.
    void end.current?.scrollIntoView()
  }, [messages.length])

  return (
    <section aria-label="Official messages" className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b px-2 pt-[env(safe-area-inset-top)] md:pl-5">
        <IconButton
          label="Back to conversations"
          className="md:hidden"
          onClick={() => void navigate("/")}
        >
          <ArrowLeft aria-hidden="true" />
        </IconButton>
        <Avatar user={sender} size="size-9 text-xs" />
        <div className="flex min-h-14 min-w-0 flex-col justify-center">
          <h2 className="text-sm font-semibold">
            <Name user={sender} />
          </h2>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <LockOpen className="size-3 shrink-0" aria-hidden="true" /> Not end-to-end encrypted
          </p>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-5">
        {error ? (
          <ErrorNote retry={() => void refetch()}>{messageOf(error)}</ErrorNote>
        ) : !data ? (
          <Spinner label="Loading messages" />
        ) : (
          <ol className="space-y-2">
            {messages.map((message, index) => {
              const at = Date.parse(message.at)
              const before = messages[index - 1]
              return (
                <li
                  key={message.id}
                  className="animate-rise"
                  style={{ "--i": index } as React.CSSProperties}
                >
                  {(!before || !sameDay(at, Date.parse(before.at))) && (
                    <p className="py-3 text-center text-xs text-muted">{dayLabel(at)}</p>
                  )}
                  <div className="w-fit max-w-[min(34rem,85%)] rounded-xl rounded-tl-sm bg-surface px-3 py-2 text-[0.9375rem] leading-[1.4] md:text-sm">
                    <p className="break-words whitespace-pre-wrap">{message.body}</p>
                    <time className="mt-1 block text-right text-xs text-muted">{clock(at)}</time>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        <div ref={end} />
      </div>
      <p className="border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-muted">
        From the people who run this server. You can't reply here, and unlike your chats, the server
        can read these.
      </p>
    </section>
  )
}
