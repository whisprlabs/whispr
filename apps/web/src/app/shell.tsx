import type { Me } from "@whispr/protocol"
import {
  Bookmark,
  Inbox,
  Mail,
  MessageSquare,
  Settings,
  SquarePen,
  UserRound,
  WifiOff,
} from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router"
import { attempt, client, useApp } from "../lib/client.ts"
import { isMail } from "../lib/platform.ts"
import { usePreferences } from "../lib/preferences.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Button, Empty } from "../ui/kit.tsx"
import { Mark } from "../ui/logo.tsx"
import { Glide } from "../ui/motion.tsx"
import { Chat } from "./chat.tsx"
import { Contacts } from "./contacts.tsx"
import { NewChat, NewGroup, useContacts } from "./dialogs.tsx"
import { Compose } from "./mail-compose.tsx"
import { MailList } from "./mail-list.tsx"
import { DeleteMail, MailRoute } from "./mail.tsx"
import { Official, useOfficial } from "./official.tsx"
import { Requests } from "./requests.tsx"
import { SettingsScreen } from "./settings.tsx"
import { Sidebar } from "./sidebar.tsx"

export const isRequest = (
  conversation: { detail: { members: { user: { id: string }; state: string }[] } },
  meId: string,
) => conversation.detail.members.some((m) => m.user.id === meId && m.state === "request")

function ChatRoute() {
  const { id } = useParams()
  const listed = useApp((state) => state.conversations.find((c) => c.id === id))
  // One that was opened this instant reaches the list a moment later.
  const conversation = listed ?? client.conversations.get(id!)
  const connection = useApp((state) => state.connection)
  if (conversation) return <Chat key={conversation.id} conversation={conversation} />
  return connection === "online" ? (
    <Navigate to="/" replace />
  ) : (
    <Empty title="Opening conversation">It appears here once Whispr is connected.</Empty>
  )
}

export function Shell({ me }: { me: Me }) {
  // Kept loaded here because it also says who is online right now.
  useContacts()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [dialog, setDialog] = useState<"chat" | "group" | null>(null)
  const [invited, setInvited] = useState("")
  const conversations = useApp((state) => state.conversations)
  const connection = useApp((state) => state.connection)
  const listWidth = usePreferences((state) => state.listWidth)
  const official = useOfficial()
  const inChat = pathname.startsWith("/c/") || pathname === "/official"
  const showsList = !isMail && (pathname === "/" || inChat)
  const inMail = pathname.startsWith("/mail")
  // On a phone, one thing at a time: what is open covers the list and the tabs.
  const reading = inChat || pathname.startsWith("/mail/")
  const unreadMail = useApp((state) => state.mail.some((thread) => thread.unread > 0))
  const requests = conversations.filter((c) => isRequest(c, me.id)).length
  const unread =
    conversations.some((c) => c.unread > 0 && !c.settings.muted && !isRequest(c, me.id)) ||
    official.data?.messages.some((message) => !message.read)

  useEffect(() => {
    // Profile links carry the name after "#", which browsers never send to a server.
    const username = /^#add=([a-z0-9_]{3,24})$/i.exec(location.hash)?.[1]
    if (username && !isMail) {
      setInvited(username)
      setDialog("chat")
      history.replaceState(null, "", location.pathname)
    }
    const open = (event: Event) => void navigate((event as CustomEvent<string>).detail)
    window.addEventListener("whispr:open", open)
    return () => window.removeEventListener("whispr:open", open)
  }, [navigate])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "k") {
        event.preventDefault()
        if (isMail) {
          if (!inMail) void navigate("/mail")
          return void setTimeout(() => document.getElementById("mail-search")?.focus())
        }
        if (!showsList) void navigate("/")
        setTimeout(() => document.getElementById("chat-search")?.focus())
      } else if (event.altKey && event.code === "KeyN") {
        event.preventDefault()
        if (isMail) void navigate("/mail/new")
        else setDialog("chat")
      } else if (isMail) {
        return
      } else if (event.altKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault()
        const visible = conversations.filter((c) => !c.settings.archived && !isRequest(c, me.id))
        const index = visible.findIndex((c) => pathname === `/c/${c.id}`)
        const next = visible[index + (event.key === "ArrowDown" ? 1 : -1)]
        if (next) void navigate(`/c/${next.id}`)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [conversations, inMail, me.id, navigate, pathname, showsList])

  const openSaved = () =>
    void attempt(async () => {
      const saved = conversations.find((c) => c.detail.kind === "self")
      void navigate(`/c/${saved?.id ?? (await client.open({ kind: "self" }))}`)
    })

  return (
    <div className="flex h-dvh flex-col-reverse overflow-hidden md:flex-row">
      <Glide
        role="navigation"
        aria-label="Main"
        highlight="rounded-lg bg-surface max-md:hidden"
        className={`shrink-0 items-center border-t pb-[env(safe-area-inset-bottom)] md:flex md:w-16 md:flex-col md:border-t-0 md:border-r md:py-3 ${reading ? "hidden" : "flex"}`}
      >
        <Mark draw className="mb-4 hidden w-8 md:block" />
        {!isMail && (
          <Tab to="/" label="Chats" dot={unread ?? false} active={showsList}>
            <MessageSquare aria-hidden="true" />
          </Tab>
        )}
        <Tab
          to="/mail"
          label={isMail ? "Inbox" : "Mail"}
          dot={unreadMail}
          active={inMail && !(isMail && pathname === "/mail/new")}
        >
          <Mail aria-hidden="true" />
        </Tab>
        {isMail ? (
          <>
            {me.verified && (
              <Tab to="/mail/new" label="Write">
                <SquarePen aria-hidden="true" />
              </Tab>
            )}
            {/* The server sends this on to the main address. */}
            <a href="/app/" className={tabStyle(false)}>
              <MessageSquare aria-hidden="true" />
              Chats
            </a>
          </>
        ) : (
          <>
            <Tab to="/contacts" label="Contacts">
              <UserRound aria-hidden="true" />
            </Tab>
            <Tab to="/requests" label="Requests" dot={requests > 0}>
              <Inbox aria-hidden="true" />
            </Tab>
            <button type="button" className={tabStyle(false)} onClick={openSaved}>
              <Bookmark aria-hidden="true" />
              Saved
            </button>
          </>
        )}
        <Tab to="/settings" label="Settings">
          <Settings aria-hidden="true" />
        </Tab>
        <NavLink
          to="/settings/profile"
          aria-label={`Your profile, ${me.displayName}`}
          title={me.displayName}
          className="press mt-auto hidden rounded-full hover:scale-110 md:block"
        >
          <Avatar user={me} size="size-9 text-xs" />
        </NavLink>
      </Glide>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {connection !== "online" && (
          <p
            role="status"
            className="flex animate-enter items-center justify-center gap-2 border-b bg-surface px-4 py-1.5 text-xs text-muted"
          >
            <WifiOff className="size-3.5" aria-hidden="true" />
            {connection === "connecting"
              ? "Connecting"
              : inMail
                ? "Offline. You can read your mail, and send it once you're back."
                : "Offline. Messages you write are sent when you're back."}
          </p>
        )}
        <div className="flex min-h-0 flex-1">
          {(showsList || inMail) && (
            <>
              <div
                className={`min-h-0 w-full shrink-0 md:block md:w-(--list) ${reading ? "hidden" : ""}`}
                style={{ "--list": `${listWidth}px` } as React.CSSProperties}
              >
                {inMail ? (
                  <MailList me={me} />
                ) : (
                  <Sidebar
                    me={me}
                    onNewChat={() => setDialog("chat")}
                    onNewGroup={() => setDialog("group")}
                  />
                )}
              </div>
              <Resizer />
            </>
          )}
          <main
            className={`min-w-0 flex-1 ${pathname === "/" || pathname === "/mail" ? "hidden md:block" : ""}`}
          >
            <Routes>
              {isMail && <Route path="/" element={<Navigate to="/mail" replace />} />}
              <Route path="/c/:id" element={<ChatRoute />} />
              <Route path="/official" element={<Official />} />
              <Route
                path="/mail"
                element={
                  <div className="grid h-full place-items-center">
                    <Empty title="Pick a mail">
                      {me.verified
                        ? "Or write one with the pen above the list."
                        : "What arrived before stays here."}
                    </Empty>
                  </div>
                }
              />
              <Route
                path="/mail/new"
                element={me.verified ? <Compose /> : <Navigate to="/mail" replace />}
              />
              <Route path="/mail/:id" element={<MailRoute me={me} />} />
              <Route path="/contacts" element={<Contacts onAdd={() => setDialog("chat")} />} />
              <Route path="/requests" element={<Requests />} />
              <Route path="/settings/:section?" element={<SettingsScreen me={me} />} />
              <Route
                path="/"
                element={
                  <div className="grid h-full place-items-center">
                    <Empty
                      title="Pick a conversation"
                      action={
                        <Button variant="primary" onClick={() => setDialog("chat")}>
                          New message
                        </Button>
                      }
                    >
                      Or start one with somebody's username.
                    </Empty>
                  </div>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
        </div>
      </div>
      {dialog === "chat" && (
        <NewChat
          initial={invited}
          onClose={() => {
            setDialog(null)
            setInvited("")
          }}
          onGroup={() => setDialog("group")}
        />
      )}
      <DeleteMail />
      {dialog === "group" && <NewGroup onClose={() => setDialog(null)} />}
    </div>
  )
}

const tabStyle = (active: boolean) =>
  `relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 press rounded-lg text-[0.6875rem] font-medium hover:text-text md:w-14 md:flex-none [&_svg]:size-5 ${active ? "text-text" : "text-muted"}`

function Tab({
  to,
  label,
  dot = false,
  active,
  children,
}: {
  to: string
  label: string
  dot?: boolean
  active?: boolean
  children: ReactNode
}) {
  return (
    <NavLink
      to={to}
      end={to === "/mail"}
      data-on={active}
      className={({ isActive }) => tabStyle(active ?? isActive)}
    >
      <span className="relative">
        {children}
        {dot && (
          <span className="absolute -top-0.5 -right-1 size-2 animate-land rounded-full bg-brand">
            <span className="sr-only">New</span>
          </span>
        )}
      </span>
      {label}
    </NavLink>
  )
}

function Resizer() {
  const { listWidth, set } = usePreferences()
  const resize = (width: number) =>
    set({ listWidth: Math.round(Math.min(460, Math.max(260, width))) })
  return (
    <div
      role="separator"
      aria-label="Resize list"
      aria-orientation="vertical"
      aria-valuenow={listWidth}
      aria-valuemin={260}
      aria-valuemax={460}
      tabIndex={0}
      className="relative hidden w-px shrink-0 cursor-col-resize bg-line transition-colors after:absolute after:inset-y-0 after:-inset-x-1.5 hover:bg-brand md:block"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") resize(listWidth - 20)
        if (event.key === "ArrowRight") resize(listWidth + 20)
      }}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          const start = event.currentTarget.previousElementSibling!.getBoundingClientRect().left
          resize(event.clientX - start)
        }
      }}
    />
  )
}
