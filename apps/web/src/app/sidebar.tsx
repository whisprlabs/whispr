import type { Me } from "@whispr/protocol"
import type { Conversation, LocalMessage } from "@whispr/sdk"
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Pin,
  PinOff,
  Search,
  SquarePen,
  Trash2,
  Users,
} from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useMatch, useNavigate } from "react-router"
import { attempt, client, useApp } from "../lib/client.ts"
import { nameIn, peerOf, previewOf, relative, titleOf } from "../lib/format.ts"
import { usePreferences } from "../lib/preferences.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Badges } from "../ui/badges.tsx"
import { Button, Empty, IconButton, RightClick, type MenuItem } from "../ui/kit.tsx"
import { Wordmark } from "../ui/logo.tsx"
import { Glide, Speaking, useTravel } from "../ui/motion.tsx"
import { AppNotice } from "./move.tsx"
import { OfficialRow } from "./official.tsx"
import { isRequest } from "./shell.tsx"

const FILTERS = ["All", "Unread", "Groups", "Archived"] as const
type Filter = (typeof FILTERS)[number]

const matches = (conversation: Conversation, filter: Filter) => {
  if (filter === "Archived") return conversation.settings.archived
  if (conversation.settings.archived) return false
  if (filter === "Unread") return conversation.unread > 0
  return filter === "All" || conversation.detail.kind === "group"
}

export function Sidebar({
  me,
  onNewChat,
  onNewGroup,
}: {
  me: Me
  onNewChat: () => void
  onNewGroup: () => void
}) {
  const navigate = useNavigate()
  const openId = useMatch("/c/:id")?.params.id
  const { conversations, typing, online } = useApp()
  const [filter, setFilter] = useState<Filter>("All")
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<LocalMessage[]>([])

  useEffect(() => {
    if (query.trim().length < 2) return setFound([])
    const timer = setTimeout(
      () => void attempt(() => client.search(query)).then((m) => setFound(m ?? [])),
      150,
    )
    return () => clearTimeout(timer)
  }, [query])

  const needle = query.trim().toLowerCase()
  const visible = conversations.filter(
    (c) =>
      !isRequest(c, me.id) &&
      (needle
        ? titleOf(c, me.id).toLowerCase().includes(needle) ||
          peerOf(c, me.id)?.username.includes(needle)
        : matches(c, filter)),
  )

  const list = useTravel<HTMLUListElement>(visible.map((c) => c.id).join())

  return (
    <section aria-label="Conversations" className="flex h-full flex-col">
      <header className="flex items-center justify-between py-2 pr-2 pl-4">
        <h1>
          <Wordmark />
        </h1>
        <div className="flex">
          <IconButton label="New group" onClick={onNewGroup}>
            <Users aria-hidden="true" />
          </IconButton>
          <IconButton label="New message" onClick={onNewChat}>
            <SquarePen aria-hidden="true" />
          </IconButton>
        </div>
      </header>
      <div className="relative px-3">
        <Search
          className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
        <input
          id="chat-search"
          type="search"
          aria-label="Search people and messages"
          placeholder="Search people and messages"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-11 w-full rounded-lg border bg-surface pr-3 pl-9 text-base transition-colors hover:border-muted/50 focus:border-muted placeholder:text-muted md:h-9 md:text-sm"
        />
      </div>
      {!needle && (
        <Glide
          role="group"
          aria-label="Filter conversations"
          highlight="rounded-md bg-surface"
          className="flex gap-1 px-3 py-2"
        >
          {FILTERS.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={filter === name}
              onClick={() => setFilter(name)}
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
        {!needle && filter === "All" && <OfficialRow />}
        {needle && visible.length > 0 && <ListLabel>Conversations</ListLabel>}
        <ul ref={list}>
          {visible.map((conversation) => (
            <li key={conversation.id} data-row={conversation.id}>
              <RightClick items={conversationMenu(conversation, () => void navigate("/"))}>
                <ConversationRow
                  conversation={conversation}
                  meId={me.id}
                  open={conversation.id === openId}
                  typing={Object.keys(typing[conversation.id] ?? {})}
                  online={online[peerOf(conversation, me.id)?.id ?? ""] ?? false}
                  onOpen={() => void navigate(`/c/${conversation.id}`)}
                />
              </RightClick>
            </li>
          ))}
        </ul>
        {found.length > 0 && (
          <>
            <ListLabel>Messages</ListLabel>
            <ul>
              {found.map((message) => {
                const conversation = conversations.find((c) => c.id === message.conversationId)
                if (!conversation) return null
                return (
                  <li key={message.id}>
                    <button
                      type="button"
                      onClick={() =>
                        void navigate(`/c/${conversation.id}`, { state: { jump: message.id } })
                      }
                      className="block w-full px-4 py-2.5 text-left hover:bg-surface"
                    >
                      <span className="flex justify-between gap-3 text-xs text-muted">
                        <span className="truncate">{titleOf(conversation, me.id)}</span>
                        <time>{relative(message.at)}</time>
                      </span>
                      <span className="line-clamp-2 text-sm">
                        {nameIn(conversation, message.senderId, me.id)}:{" "}
                        {message.body || message.file?.name}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {needle && visible.length === 0 && found.length === 0 && (
          <Empty title="Nothing found">
            Search runs on this device, so it only covers messages stored here.
          </Empty>
        )}
        {!needle && visible.length === 0 && (
          <Empty
            title={filter === "All" ? "No conversations yet" : `Nothing in ${filter.toLowerCase()}`}
            action={
              filter === "All" && (
                <Button variant="primary" onClick={onNewChat}>
                  New message
                </Button>
              )
            }
          >
            {filter === "All" && "Ask someone for their username and say hello."}
          </Empty>
        )}
      </Glide>
      <AppNotice />
    </section>
  )
}

const ListLabel = ({ children }: { children: ReactNode }) => (
  <h2 className="px-4 pt-3 pb-1 text-xs font-medium text-muted">{children}</h2>
)

export function ConversationRow({
  conversation,
  meId,
  open,
  typing,
  online,
  onOpen,
  ...rest
}: {
  conversation: Conversation
  meId: string
  open: boolean
  typing: string[]
  online: boolean
  onOpen?: () => void
}) {
  const compact = usePreferences((state) => state.density === "compact")
  const { kind } = conversation.detail
  const { muted, pinned, draft } = conversation.settings
  const unread = conversation.unread
  return (
    <button
      type="button"
      {...rest}
      onClick={onOpen}
      aria-current={open ? "page" : undefined}
      className={`flex w-full items-center gap-3 rounded-lg px-2 text-left transition-colors hover:bg-surface/60 ${compact ? "py-1.5" : "py-2.5"}`}
    >
      <Avatar
        user={peerOf(conversation, meId)}
        group={kind === "group"}
        self={kind === "self"}
        online={online}
        size={compact ? "size-8 text-xs" : "size-11 text-sm"}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={`truncate text-sm ${unread ? "font-semibold" : "font-medium"}`}>
              {titleOf(conversation, meId)}
            </span>
            <Badges user={peerOf(conversation, meId)} />
          </span>
          {conversation.last && (
            <time className="shrink-0 text-xs text-muted">{relative(conversation.last.at)}</time>
          )}
        </span>
        <span className="mt-0.5 flex items-center gap-2 text-[0.8125rem] text-muted">
          <span className={`min-w-0 flex-1 truncate ${unread ? "text-text" : ""}`}>
            {typing.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-brand-text">
                {kind === "group"
                  ? `${nameIn(conversation, typing[0]!, meId)} is typing`
                  : "Typing"}
                <Speaking />
              </span>
            ) : draft && !open ? (
              <>
                <span className="text-brand-text">Draft:</span> {draft}
              </>
            ) : (
              previewOf(conversation, meId)
            )}
          </span>
          {muted && <BellOff className="size-3.5 shrink-0" aria-label="Muted" />}
          {pinned && <Pin className="size-3.5 shrink-0" aria-label="Pinned" />}
          {unread > 0 && (
            <span
              // A new number is a new badge, so each arrival is felt.
              key={unread}
              className={`min-w-5 shrink-0 animate-bump rounded-full px-1.5 text-center text-xs leading-5 font-medium ${muted ? "bg-raised text-text" : "bg-brand text-on-brand"}`}
            >
              {unread > 99 ? "99+" : unread}
              <span className="sr-only"> unread</span>
            </span>
          )}
        </span>
      </span>
    </button>
  )
}

export function conversationMenu(conversation: Conversation, onGone: () => void): MenuItem[] {
  const { id, settings, left } = conversation
  const flip = (key: "pinned" | "muted" | "archived") =>
    void attempt(() => client.setLocal(id, { [key]: !settings[key] }))
  return [
    {
      label: settings.pinned ? "Unpin" : "Pin to top",
      icon: settings.pinned ? <PinOff /> : <Pin />,
      onSelect: () => flip("pinned"),
    },
    {
      label: settings.muted ? "Unmute" : "Mute",
      icon: settings.muted ? <Bell /> : <BellOff />,
      onSelect: () => flip("muted"),
    },
    {
      label: settings.archived ? "Move out of archive" : "Archive",
      icon: settings.archived ? <ArchiveRestore /> : <Archive />,
      onSelect: () => flip("archived"),
    },
    ...(left
      ? [
          {
            label: "Delete from this device",
            icon: <Trash2 />,
            danger: true,
            onSelect: () => {
              onGone()
              void attempt(() => client.forget(id))
            },
          },
        ]
      : []),
  ]
}
