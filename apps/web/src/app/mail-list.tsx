import type { Me } from "@whispr/protocol"
import { Check, Copy, LockOpen, MailOpen, MailPlus, Search, SquarePen, Trash2 } from "lucide-react"
import { useState } from "react"
import { Link, useMatch, useNavigate } from "react-router"
import { attempt, client, toast, useApp } from "../lib/client.ts"
import { relative } from "../lib/format.ts"
import { mailPeople, type MailThread } from "../lib/mail.ts"
import { isMail } from "../lib/platform.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Button, Empty, IconButton, RightClick, type MenuItem } from "../ui/kit.tsx"
import { Wordmark } from "../ui/logo.tsx"
import { Glide, useTravel } from "../ui/motion.tsx"

const BOXES = ["Inbox", "Unread", "Sent"] as const
type Box = (typeof BOXES)[number]
const holds = (thread: MailThread, box: Box) =>
  box === "Unread" ? thread.unread > 0 : thread.mails.some((mail) => mail.mine === (box === "Sent"))

const says = ({ subject, mails }: MailThread, needle: string) =>
  [
    subject,
    ...mails.flatMap((mail) => [
      mail.text,
      ...[mail.from, ...mail.to].flatMap(({ name, address }) => [name, address]),
    ]),
  ].some((text) => text.toLowerCase().includes(needle))

export function MailList({ me }: { me: Me }) {
  const navigate = useNavigate()
  const open = useMatch("/mail/:id")?.params.id
  const threads = useApp((state) => state.mail)
  const [box, setBox] = useState<Box>("Inbox")
  const [query, setQuery] = useState("")
  const needle = query.trim().toLowerCase()
  const visible = threads.filter((thread) => (needle ? says(thread, needle) : holds(thread, box)))
  const list = useTravel<HTMLUListElement>(visible.map((thread) => thread.id).join())
  const compose = () => void navigate("/mail/new")

  return (
    <section aria-label="Mail" className="flex h-full flex-col">
      <header className="flex items-center justify-between py-2 pr-2 pl-4">
        <h1 className="flex min-h-11 items-center text-lg font-semibold">
          {isMail ? <Wordmark /> : "Mail"}
        </h1>
        {me.verified && (
          <IconButton label="New mail" onClick={compose}>
            <SquarePen aria-hidden="true" />
          </IconButton>
        )}
      </header>
      <div className="relative px-3">
        <Search
          className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
        <input
          id="mail-search"
          type="search"
          aria-label="Search mail"
          placeholder="Search mail"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-11 w-full rounded-lg border bg-surface pr-3 pl-9 text-base transition-colors hover:border-muted/50 focus:border-muted placeholder:text-muted md:h-9 md:text-sm"
        />
      </div>
      {!needle && (
        <Glide
          role="group"
          aria-label="Filter mail"
          highlight="rounded-md bg-surface"
          className="flex gap-1 px-3 py-2"
        >
          {BOXES.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={box === name}
              onClick={() => setBox(name)}
              className="min-h-11 rounded-md px-2.5 press text-[0.8125rem] text-muted hover:text-text aria-pressed:text-text md:min-h-7"
            >
              {name}
            </button>
          ))}
        </Glide>
      )}
      <Glide
        highlight="rounded-lg bg-surface"
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-4"
      >
        <ul ref={list}>
          {visible.map((thread) => (
            <li key={thread.id} data-row={thread.id}>
              <RightClick
                items={mailMenu(thread, () => {
                  if (thread.id === open) void navigate("/mail")
                })}
              >
                <Row thread={thread} me={me} open={thread.id === open} sent={box === "Sent"} />
              </RightClick>
            </li>
          ))}
        </ul>
        {visible.length === 0 && (
          <Nothing
            needle={needle}
            box={box}
            any={threads.length > 0}
            onCompose={me.verified ? compose : undefined}
            emails={me.mail?.sends ?? false}
          />
        )}
      </Glide>
      {me.verified && me.mail && <AddressRow username={me.username} mail={me.mail} />}
    </section>
  )
}

function Nothing({
  needle,
  box,
  any,
  onCompose,
  emails,
}: {
  needle: string
  box: Box
  any: boolean
  onCompose: (() => void) | undefined
  emails: boolean
}) {
  if (needle) {
    return (
      <Empty title="Nothing found">
        Search runs on this device, so it only covers mail stored here.
      </Empty>
    )
  }
  if (box === "Unread" && any) return <Empty title="Nothing unread" />
  if (!onCompose) {
    return (
      <Empty title="Whispr Mail is for verified accounts">
        Your account doesn't have the verified badge. The people who run this server give it out.
      </Empty>
    )
  }
  return (
    <Empty
      title={box === "Sent" ? "Nothing sent yet" : "No mail yet"}
      action={
        <Button variant="primary" onClick={onCompose}>
          Write a mail
        </Button>
      }
    >
      For the things that are too long for a chat.{" "}
      {emails ? "All you need is a username or an email address." : "All you need is a username."}
    </Empty>
  )
}

function Row({
  thread,
  me,
  open,
  sent,
  ...rest
}: {
  thread: MailThread
  me: Me
  open: boolean
  sent: boolean
}) {
  const { last, mails, subject, unread } = thread
  const incoming = mails.filter((mail) => !mail.mine)
  const who =
    sent || incoming.length === 0
      ? `To ${mailPeople(last.to.filter((person) => person.id !== me.id))}`
      : mailPeople(incoming.map((mail) => mail.from))
  const face = sent ? last.to[0] : (incoming.at(-1)?.from ?? last.to[0])
  return (
    <Link
      {...rest}
      to={`/mail/${thread.id}`}
      aria-current={open ? "page" : undefined}
      className="flex gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface/60"
    >
      <Avatar
        user={{ displayName: face?.name || face?.address || "?", avatarId: null }}
        size="size-9 text-xs"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`truncate text-sm ${unread ? "font-semibold" : "font-medium"}`}>
            {who}
          </span>
          <time className="shrink-0 text-xs text-muted">{relative(last.at)}</time>
        </span>
        <span className="flex items-center gap-2">
          <span
            className={`min-w-0 flex-1 truncate text-[0.8125rem] ${unread ? "font-medium" : ""}`}
          >
            {subject}
            {mails.length > 1 && <span className="text-muted"> ({mails.length})</span>}
          </span>
          {unread > 0 && (
            <span className="size-2 shrink-0 animate-land rounded-full bg-brand">
              <span className="sr-only">Unread</span>
            </span>
          )}
        </span>
        <span className="flex items-center gap-1.5 text-[0.8125rem] text-muted">
          {last.outside && (
            <LockOpen className="size-3 shrink-0" aria-label="Email from outside Whispr" />
          )}
          <span className="truncate">
            {last.mine && "You: "}
            {last.text.slice(0, 200) || last.files[0]?.name || "Nothing written"}
          </span>
        </span>
      </span>
    </Link>
  )
}

/** My address, or the way to get one. */
function AddressRow({ username, mail }: { username: string; mail: NonNullable<Me["mail"]> }) {
  const [copied, setCopied] = useState(false)
  const style =
    "flex min-h-12 items-center gap-2.5 border-t px-4 text-left text-[0.8125rem] text-muted transition-colors hover:bg-surface hover:text-text [&_svg]:size-4 [&_svg]:shrink-0"
  const name = mail.addresses.includes(username) ? username : mail.addresses[0]
  if (!name) {
    return (
      <Link to="/settings/mail" className={style}>
        <MailPlus aria-hidden="true" />
        Get your own email address
      </Link>
    )
  }
  const address = `${name}@${mail.domain}`
  return (
    <button
      type="button"
      className={style}
      onClick={() =>
        void attempt(async () => {
          await navigator.clipboard.writeText(address)
          toast("Address copied")
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        })
      }
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span className="sr-only">Copy my address</span>
      <span className="truncate">{address}</span>
    </button>
  )
}

export function mailMenu(thread: MailThread, onGone: () => void): MenuItem[] {
  const received = thread.mails.filter((mail) => !mail.mine)
  const mark = (ids: string[], as: "unread" | "deleted") =>
    void attempt(() => client.mail.mark(ids, as))
  return [
    ...(received.length > 0 && thread.unread === 0
      ? [
          {
            label: "Mark as unread",
            icon: <MailOpen />,
            onSelect: () => {
              onGone()
              mark([received.at(-1)!.id], "unread")
            },
          },
        ]
      : []),
    {
      label: "Delete",
      icon: <Trash2 />,
      danger: true,
      onSelect: () =>
        window.dispatchEvent(new CustomEvent("whispr:delete-mail", { detail: thread.id })),
    },
  ]
}
