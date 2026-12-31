import type { Conversation, LocalMessage } from "@whispr/sdk"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerUpLeft,
  Forward,
  Info,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Search,
  ShieldCheck,
  SmilePlus,
  Trash2,
  X,
} from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router"
import { attempt, client, toast, useApp, useMessages } from "../lib/client.ts"
import { dayLabel, fileLabel, nameIn, peerOf, sameDay, titleOf } from "../lib/format.ts"
import { QUICK } from "../lib/emoji.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Badges } from "../ui/badges.tsx"
import { Speaking } from "../ui/motion.tsx"
import { Button, Dialog, IconButton, Spinner, type MenuItem } from "../ui/kit.tsx"
import { Composer, type ComposerHandle } from "./composer.tsx"
import { ForwardDialog, VerifyDialog } from "./dialogs.tsx"
import { InfoPanel } from "./info.tsx"
import { MessageRow } from "./message.tsx"
import { RequestBar } from "./requests.tsx"
import { isRequest } from "./shell.tsx"

type Row =
  | { key: string; type: "day"; at: number }
  | { key: string; type: "unread" }
  | { key: string; type: "message"; message: LocalMessage; first: boolean }

const RUN = 5 * 60_000

function toRows(messages: LocalMessage[], unreadFrom: string | null): Row[] {
  const rows: Row[] = []
  let previous: LocalMessage | undefined
  for (const message of messages) {
    const newDay = !previous || !sameDay(previous.at, message.at)
    if (newDay)
      rows.push({ key: `day-${new Date(message.at).toDateString()}`, type: "day", at: message.at })
    if (message.id === unreadFrom) rows.push({ key: "unread", type: "unread" })
    const first =
      newDay ||
      message.id === unreadFrom ||
      previous?.senderId !== message.senderId ||
      message.at - previous.at > RUN
    rows.push({ key: message.id, type: "message", message, first })
    previous = message
  }
  return rows
}

export function Chat({ conversation }: { conversation: Conversation }) {
  const { id, detail } = conversation
  const navigate = useNavigate()
  const location = useLocation()
  const me = useApp((state) => state.me)!
  const typing = useApp((state) => state.typing[id])
  const online = useApp((state) => state.online)
  const { messages, hasMore, loadOlder, reach } = useMessages(id)

  const [replyTo, setReplyTo] = useState<LocalMessage | null>(null)
  const [editing, setEditing] = useState<LocalMessage | null>(null)
  const [forwarding, setForwarding] = useState<LocalMessage | null>(null)
  const [deleting, setDeleting] = useState<LocalMessage | null>(null)
  const [reacting, setReacting] = useState<LocalMessage | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [searching, setSearching] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const [target, setTarget] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const composer = useRef<ComposerHandle>(null)

  const peer = peerOf(conversation, me.id)
  const role = detail.members.find((m) => m.user.id === me.id)?.role
  const isAdmin = role === "owner" || role === "admin"
  const waiting = peer && detail.members.some((m) => m.user.id === peer.id && m.state === "request")
  const request = isRequest(conversation, me.id)
  const silent = detail.announceOnly && !isAdmin
  const verified = peer ? client.isVerified(peer.id) : false

  // Decided once, when the conversation opens, so the line doesn't move while you read.
  const [unread] = useState(conversation.unread)
  const [unreadFrom, setUnreadFrom] = useState<string | null>(null)
  const decided = useRef(false)
  useEffect(() => {
    if (!messages || decided.current) return
    decided.current = true
    const incoming = messages.filter((m) => m.kind !== "notice" && m.senderId !== me.id)
    if (unread > 0) setUnreadFrom(incoming.at(-unread)?.id ?? null)
  }, [messages, me.id, unread])

  const rows = useMemo(() => toRows(messages ?? [], unreadFrom), [messages, unreadFrom])
  const byId = useMemo(() => new Map(messages?.map((m) => [m.id, m])), [messages])
  const mentions = useMemo(
    () => new Set(detail.members.map((m) => m.user.username.toLowerCase())),
    [detail.members],
  )
  const pinned = messages?.findLast((m) => m.pinned)

  const scroller = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => (rows[index]?.type === "message" ? 54 : 40),
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 10,
    anchorTo: "end",
    followOnAppend: true,
    scrollEndThreshold: 120,
  })
  const items = virtualizer.getVirtualItems()
  const atEnd = rows.length === 0 || virtualizer.isAtEnd(120)

  const loaded = messages !== null
  useLayoutEffect(() => {
    if (loaded) virtualizer.scrollToEnd()
  }, [loaded, virtualizer])

  const loading = useRef(false)
  const nearTop = (items[0]?.index ?? 99) < 4
  useEffect(() => {
    if (!nearTop || !hasMore || loading.current) return
    loading.current = true
    void loadOlder().finally(() => {
      loading.current = false
    })
  })

  const jump = async (messageId: string) => {
    const message = byId.get(messageId) ?? (await client.message(messageId))
    if (!message) return
    await reach(message)
    setTarget(messageId)
  }
  useEffect(() => {
    if (!target) return
    const index = rows.findIndex((row) => row.key === target)
    if (index < 0) return
    virtualizer.scrollToIndex(index, { align: "center" })
    const timer = setTimeout(() => setTarget(null), 1600)
    return () => clearTimeout(timer)
  }, [target, rows, virtualizer])
  const wanted = (location.state as { jump?: string } | null)?.jump
  useEffect(() => {
    if (loaded && wanted) void jump(wanted)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jump once per link, not per render
  }, [loaded, wanted])

  useEffect(() => {
    const read = () => {
      if (conversation.unread > 0 && atEnd && !document.hidden && document.hasFocus() && !request) {
        void client.markRead(id).catch(() => undefined)
      }
    }
    read()
    window.addEventListener("focus", read)
    return () => window.removeEventListener("focus", read)
  }, [conversation.unread, atEnd, id, request])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault()
        setSearching(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  function menuFor(message: LocalMessage): MenuItem[] {
    const own = message.senderId === me.id
    const sent = message.seq !== null
    const list: (MenuItem | false)[] = [
      sent && { label: "React", icon: <SmilePlus />, onSelect: () => setReacting(message) },
      sent && { label: "Reply", icon: <CornerUpLeft />, onSelect: () => setReplyTo(message) },
      message.body !== "" && {
        label: "Copy text",
        icon: <Copy />,
        onSelect: () =>
          void attempt(async () => {
            await navigator.clipboard.writeText(message.body)
            toast("Copied")
          }),
      },
      { label: "Forward", icon: <Forward />, onSelect: () => setForwarding(message) },
      sent &&
        (isAdmin || detail.kind !== "group") && {
          label: message.pinned ? "Unpin" : "Pin",
          icon: message.pinned ? <PinOff /> : <Pin />,
          onSelect: () => void attempt(() => client.pin(message, !message.pinned)),
        },
      own &&
        sent &&
        message.body !== "" && {
          label: "Edit",
          icon: <Pencil />,
          onSelect: () => (setReplyTo(null), setEditing(message)),
        },
      { label: "Delete", icon: <Trash2 />, danger: true, onSelect: () => setDeleting(message) },
    ]
    return list.filter((item) => item !== false)
  }

  const typists = Object.keys(typing ?? {})
  const status =
    typists.length > 0
      ? detail.kind === "group"
        ? `${nameIn(conversation, typists[0]!, me.id)} is typing`
        : "Typing"
      : detail.kind === "group"
        ? `${detail.members.length} ${detail.members.length === 1 ? "member" : "members"}`
        : detail.kind === "self"
          ? "Only on your devices"
          : online[peer?.id ?? ""]
            ? "Online"
            : `@${peer?.username ?? ""}`

  return (
    <div className="flex h-full overflow-hidden">
      <section
        aria-label={titleOf(conversation, me.id)}
        className="relative flex min-w-0 flex-1 animate-enter flex-col"
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(event.dataTransfer.types.includes("Files"))
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          composer.current?.addFiles([...event.dataTransfer.files])
        }}
      >
        <header className="flex items-center gap-1 border-b px-2 pt-[env(safe-area-inset-top)] md:pl-5">
          <IconButton
            label="Back to conversations"
            className="md:hidden"
            onClick={() => void navigate("/")}
          >
            <ArrowLeft aria-hidden="true" />
          </IconButton>
          <button
            type="button"
            onClick={() => setShowInfo(true)}
            className="flex min-h-14 min-w-0 flex-1 items-center gap-3 text-left"
          >
            <Avatar
              user={peer}
              group={detail.kind === "group"}
              self={detail.kind === "self"}
              online={online[peer?.id ?? ""] ?? false}
              size="size-9 text-xs"
            />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <h2 className="truncate text-sm font-semibold">{titleOf(conversation, me.id)}</h2>
                <Badges user={peer} />
              </span>
              <span className="flex items-center gap-1.5 truncate text-xs text-muted">
                {verified ? (
                  <ShieldCheck
                    className="size-3.5 shrink-0 text-ok"
                    aria-label="Encrypted and verified"
                  />
                ) : (
                  <Lock className="size-3 shrink-0" aria-label="End-to-end encrypted" />
                )}
                <span className={typists.length > 0 ? "text-brand-text" : ""}>{status}</span>
                {typists.length > 0 && <Speaking className="h-2.5 text-brand-text" />}
              </span>
            </span>
          </button>
          <IconButton
            label="Search this conversation"
            active={searching}
            onClick={() => setSearching(!searching)}
          >
            <Search aria-hidden="true" />
          </IconButton>
          <IconButton label="Details" active={showInfo} onClick={() => setShowInfo(!showInfo)}>
            <Info aria-hidden="true" />
          </IconButton>
        </header>

        {searching && (
          <SearchBar conversationId={id} onJump={jump} onClose={() => setSearching(false)} />
        )}
        {pinned && (
          <button
            type="button"
            onClick={() => void jump(pinned.id)}
            className="flex min-h-11 items-center gap-3 border-b px-5 text-left text-sm hover:bg-surface"
          >
            <Pin className="size-4 shrink-0 text-muted" aria-label="Pinned message" />
            <span className="truncate">{pinned.body || fileLabel(pinned)}</span>
          </button>
        )}

        <div
          ref={scroller}
          role="log"
          aria-label="Messages"
          aria-busy={!loaded}
          tabIndex={0}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain py-3 -outline-offset-2"
        >
          {!loaded && <Spinner label="Loading messages" />}
          {loaded && rows.length === 0 && (
            <div className="mt-auto px-6 pb-6 text-center text-sm text-muted">
              <Lock className="mx-auto mb-2 size-4" aria-hidden="true" />
              {detail.kind === "self"
                ? "Notes and files you send here reach your own devices and nobody else."
                : "Messages here are end-to-end encrypted. Only the people in this conversation can read them."}
            </div>
          )}
          <div
            className="relative mt-auto w-full shrink-0"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {items.map((item) => {
              const row = rows[item.index]
              if (!row) return null
              return (
                <div
                  key={item.key}
                  ref={virtualizer.measureElement}
                  data-index={item.index}
                  className="absolute inset-x-0 top-0"
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  {row.type === "day" ? (
                    <p className="py-3 text-center text-xs text-muted">{dayLabel(row.at)}</p>
                  ) : row.type === "unread" ? (
                    <p className="flex items-center gap-3 px-5 py-2 text-xs text-brand-text before:h-px before:flex-1 before:bg-brand/40 after:h-px after:flex-1 after:bg-brand/40">
                      New
                    </p>
                  ) : (
                    <MessageRow
                      conversation={conversation}
                      message={row.message}
                      meId={me.id}
                      first={row.first}
                      replied={row.message.replyTo ? byId.get(row.message.replyTo) : undefined}
                      highlighted={target === row.key}
                      mentions={mentions}
                      actions={{
                        items: menuFor(row.message),
                        onReply: () => setReplyTo(row.message),
                        onReact: (emoji) => void attempt(() => client.react(row.message, emoji)),
                        onJump: (messageId) => void jump(messageId),
                        onRetry: () => void attempt(() => client.retry(row.message)),
                      }}
                    />
                  )}
                </div>
              )
            })}
          </div>
        </div>
        {!atEnd && (
          <IconButton
            label={
              conversation.unread ? `${conversation.unread} new, go to latest` : "Go to latest"
            }
            className="absolute right-4 bottom-20 z-10 animate-bump border !bg-surface shadow-lg shadow-black/30"
            onClick={() => virtualizer.scrollToEnd()}
          >
            <ArrowDown aria-hidden="true" />
          </IconButton>
        )}

        {request ? (
          <RequestBar conversation={conversation} />
        ) : conversation.left || silent || !peerExists(conversation, me.id) ? (
          <p className="border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-muted">
            {conversation.left
              ? "You're no longer in this conversation. What's here stays on this device."
              : silent
                ? "Only admins can write here."
                : "This account no longer exists."}
          </p>
        ) : (
          <>
            {waiting && (
              <p className="border-t px-5 pt-2 text-xs text-muted">
                {peer.displayName} hasn't accepted yet. You can send up to 3 messages until then.
              </p>
            )}
            <Composer
              ref={composer}
              conversation={conversation}
              meId={me.id}
              replyTo={replyTo}
              editing={editing}
              onDone={() => (setReplyTo(null), setEditing(null))}
              onEditLast={() => {
                const last = messages?.findLast(
                  (m) => m.senderId === me.id && m.body && !m.deleted && m.seq !== null,
                )
                if (last) setEditing(last)
              }}
              onSent={() => virtualizer.scrollToEnd()}
            />
          </>
        )}
        {dragging && (
          <div className="pointer-events-none absolute inset-2 z-20 grid animate-pop place-items-center rounded-xl border-2 border-dashed border-brand bg-bg/90 font-medium">
            Drop files to attach them
          </div>
        )}
      </section>

      {showInfo && (
        <InfoPanel
          conversation={conversation}
          messages={messages ?? []}
          me={me}
          onVerify={() => setVerifying(true)}
          onJump={(messageId) => {
            if (!matchMedia("(min-width: 64rem)").matches) setShowInfo(false)
            void jump(messageId)
          }}
          onClose={() => setShowInfo(false)}
        />
      )}
      {forwarding && <ForwardDialog message={forwarding} onClose={() => setForwarding(null)} />}
      {verifying && (
        <VerifyDialog conversation={conversation} onClose={() => setVerifying(false)} />
      )}
      {reacting && (
        <Dialog open title="React" onClose={() => setReacting(null)}>
          <div className="flex justify-between">
            {QUICK.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`React with ${emoji}`}
                className="press grid size-12 place-items-center rounded-lg text-2xl hover:scale-130"
                onClick={() => {
                  void attempt(() => client.react(reacting, emoji))
                  setReacting(null)
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {deleting && (
        <Dialog
          open
          title="Delete this message?"
          description={
            deleting.seq === null
              ? "It hasn't been sent, so it only exists here."
              : "Deleting for everyone asks their devices to remove it. Someone may already have read or copied it."
          }
          onClose={() => setDeleting(null)}
        >
          <div className="flex flex-col gap-2">
            {deleting.seq !== null &&
              (deleting.senderId === me.id || (isAdmin && detail.kind === "group")) && (
                <Button
                  variant="danger"
                  onClick={() => {
                    void attempt(() => client.deleteForEveryone(deleting))
                    setDeleting(null)
                  }}
                >
                  Delete for everyone
                </Button>
              )}
            <Button
              onClick={() => {
                void attempt(() => client.deleteLocally(deleting))
                setDeleting(null)
              }}
            >
              Delete from this device
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

const peerExists = (conversation: Conversation, meId: string) =>
  conversation.detail.kind !== "dm" || peerOf(conversation, meId) !== undefined

function SearchBar({
  conversationId,
  onJump,
  onClose,
}: {
  conversationId: string
  onJump: (id: string) => Promise<void>
  onClose: () => void
}) {
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<LocalMessage[]>([])
  const [index, setIndex] = useState(0)
  const show = (next: number, list = found) => {
    setIndex(next)
    if (list[next]) void onJump(list[next].id)
  }
  useEffect(() => {
    if (!query.trim()) return setFound([])
    const timer = setTimeout(() => {
      void attempt(() => client.search(query, conversationId)).then((list = []) => {
        setFound(list)
        show(0, list)
      })
    }, 200)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new query searches again
  }, [query, conversationId])
  return (
    <form
      role="search"
      className="flex animate-enter items-center gap-1 border-b px-3 py-1.5"
      onKeyDown={(event) => event.key === "Escape" && onClose()}
      onSubmit={(event) => {
        event.preventDefault()
        if (found.length > 0) show((index + 1) % found.length)
      }}
    >
      <input
        type="search"
        autoFocus
        aria-label="Search this conversation"
        placeholder="Search this conversation"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="h-10 min-w-0 flex-1 rounded-lg bg-surface px-3 text-base placeholder:text-muted md:h-9 md:text-sm"
      />
      <span role="status" className="px-2 text-xs text-muted tabular-nums">
        {query.trim() && (found.length > 0 ? `${index + 1} of ${found.length}` : "None")}
      </span>
      <IconButton
        label="Older match"
        disabled={index >= found.length - 1}
        onClick={() => show(index + 1)}
      >
        <ChevronUp aria-hidden="true" />
      </IconButton>
      <IconButton label="Newer match" disabled={index === 0} onClick={() => show(index - 1)}>
        <ChevronDown aria-hidden="true" />
      </IconButton>
      <IconButton label="Close search" onClick={onClose}>
        <X aria-hidden="true" />
      </IconButton>
    </form>
  )
}
