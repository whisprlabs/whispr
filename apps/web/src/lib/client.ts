import { SESSION_HEADER, type Me } from "@whispr/protocol"
import { WhisprClient, type Conversation, type LocalMessage, type Transport } from "@whispr/sdk"
import { QueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { create } from "zustand"
import { titleOf } from "./format.ts"
import { IdbStore } from "./idb-store.ts"
import { isApp, SERVER } from "./platform.ts"
import { usePreferences } from "./preferences.ts"

export interface Toast {
  id: number
  text: string
  tone: "info" | "error"
}
interface AppState {
  phase: "loading" | "elsewhere" | "unsupported" | "signed-out" | "ready"
  me: Me | null
  connection: "connecting" | "online" | "offline"
  conversations: Conversation[]
  typing: Record<string, Record<string, number>>
  online: Record<string, boolean>
  toasts: Toast[]
  /** Shown exactly once, straight after registering. */
  recoveryCodes: string[] | null
}
export const useApp = create<AppState>(() => ({
  phase: "loading",
  me: null,
  connection: "connecting",
  conversations: [],
  typing: {},
  online: {},
  toasts: [],
  recoveryCodes: null,
}))

export let client: WhisprClient
export const queries = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
})

let toastId = 0
export function toast(text: string, tone: Toast["tone"] = "info") {
  const id = ++toastId
  useApp.setState(({ toasts }) => ({ toasts: [...toasts.slice(-2), { id, text, tone }] }))
  setTimeout(() => dismissToast(id), tone === "error" ? 7000 : 4000)
}
export const dismissToast = (id: number) =>
  useApp.setState(({ toasts }) => ({ toasts: toasts.filter((item) => item.id !== id) }))

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong"
/** Runs an action and reports a failure where the person can see it. */
export async function attempt<T>(action: () => Promise<T>): Promise<T | undefined> {
  try {
    return await action()
  } catch (error) {
    if ((error as Error).name !== "AbortError") toast(messageOf(error), "error")
    return undefined
  }
}

const sorted = (all: Iterable<Conversation>) =>
  [...all].sort(
    (a, b) =>
      Number(b.settings.pinned) - Number(a.settings.pinned) ||
      (b.last?.at ?? Date.parse(b.detail.createdAt)) -
        (a.last?.at ?? Date.parse(a.detail.createdAt)),
  )

let refresh = 0
/** Many events can land in one tick. The list is rebuilt once per frame at most. */
function refreshConversations() {
  if (refresh) return
  refresh = window.setTimeout(() => {
    refresh = 0
    const conversations = sorted(client.conversations.values())
    useApp.setState({ conversations })
    const unread = conversations.filter((c) => c.unread > 0 && !c.settings.muted).length
    document.title = unread ? `(${unread}) Whispr` : "Whispr"
  }, 16)
}

const openConversation = (id: string) =>
  window.dispatchEvent(new CustomEvent("whispr:open", { detail: id }))

async function notify(conversation: Conversation, message: LocalMessage) {
  const { notifications, notificationPreview } = usePreferences.getState()
  if (!notifications || conversation.settings.muted || document.hasFocus()) return
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return
  const title = notificationPreview ? titleOf(conversation, client.me!.id) : "Whispr"
  const body = notificationPreview
    ? message.body || (message.file?.voice ? "Voice message" : (message.file?.name ?? ""))
    : "New message"
  if (isApp) {
    const { sendNotification } = await import("@tauri-apps/plugin-notification")
    return sendNotification({ title, body, extra: { conversation: conversation.id } })
  }
  const shown = new Notification(title, { body, tag: conversation.id, icon: "/icon-192.png" })
  shown.onclick = () => {
    window.focus()
    openConversation(conversation.id)
    shown.close()
  }
}

function connectEvents() {
  client.on("conversations", refreshConversations)
  client.on("messages", refreshConversations)
  client.on("account", () => {
    useApp.setState({ me: client.me })
    void queries.invalidateQueries({ queryKey: ["devices"] })
  })
  const loadOfficial = () => void queries.invalidateQueries({ queryKey: ["official"] })
  client.on("official", loadOfficial)
  client.on("connection", (connection) => {
    useApp.setState({ connection })
    if (connection === "online") loadOfficial()
  })
  client.on("contacts", () => {
    void queries.invalidateQueries({ queryKey: ["contacts"] })
    void queries.invalidateQueries({ queryKey: ["blocks"] })
  })
  client.on("presence", ({ userId, online }) =>
    useApp.setState((state) => ({ online: { ...state.online, [userId]: online } })),
  )
  client.on("problem", (text) => toast(text, "error"))
  client.on("signed-out", () => {
    queries.clear()
    useApp.setState({ phase: "signed-out", me: null, conversations: [], recoveryCodes: null })
  })
  client.on("typing", ({ conversationId, userId }) => {
    const until = Date.now() + 5000
    const put = (value: number | undefined) =>
      useApp.setState(({ typing }) => {
        const { [userId]: _old, ...rest } = typing[conversationId] ?? {}
        return {
          typing: { ...typing, [conversationId]: value ? { ...rest, [userId]: value } : rest },
        }
      })
    put(until)
    setTimeout(() => {
      if (useApp.getState().typing[conversationId]?.[userId] === until) put(undefined)
    }, 5000)
  })
  client.on("incoming", ({ conversation, message }) => {
    useApp.setState(({ typing }) => {
      const { [message.senderId]: _done, ...rest } = typing[conversation.id] ?? {}
      return { typing: { ...typing, [conversation.id]: rest } }
    })
    void attempt(() => notify(conversation, message))
    // The server deletes files after 30 days, so an app that keeps everything fetches them now.
    const mine = conversation.detail.members.find((member) => member.user.id === client.me?.id)
    if (isApp && message.file && mine?.state !== "request") {
      void client.openFile(message.file).catch(() => undefined)
    }
  })
  client.on("history-arrived", ({ added, missing }) => {
    toast(added === 1 ? "1 message moved here" : `${added} messages moved here`)
    if (missing) toast("Some of it didn't arrive. Move it again from your browser.", "error")
  })
  window.addEventListener("online", () => client.reconnect())
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) client.reconnect()
  })
}

export function enterApp() {
  useApp.setState({ phase: "ready", me: client.me })
  refreshConversations()
  client.start()
}

/** An app is another origin, where the server's cookie doesn't reach, so it keeps its session here. */
async function nativeClient() {
  const [{ NativeStore }, { invoke }, { onAction }] = await Promise.all([
    import("./native-store.ts"),
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-notification"),
  ])
  const store = await NativeStore.open()
  let session = await store.get<string>("session")
  void onAction(({ notification }) => {
    void invoke("show_window")
    const id = notification?.extra?.conversation
    if (typeof id === "string") openConversation(id)
  })
  const transport: Transport = {
    url: SERVER,
    headers: (): Record<string, string> => (session ? { authorization: `Bearer ${session}` } : {}),
    fetch: async (input, init) => {
      const response = await fetch(input, init)
      const fresh = response.headers.get(SESSION_HEADER)
      if (fresh) await store.write({ set: { session: (session = fresh) } })
      return response
    },
    openSocket: (url) => new WebSocket(url, ["whispr", session ?? "none"]),
  }
  return new WhisprClient(transport, store)
}
const browserClient = async () =>
  new WhisprClient(
    {
      url: SERVER,
      fetch: (input, init) => fetch(input, init),
      openSocket: (url) => new WebSocket(url),
    },
    await IdbStore.open(),
  )

const supported = () => "locks" in navigator && "indexedDB" in window && crypto.subtle !== undefined

/**
 * Two tabs advancing the same group keys would corrupt them, so exactly one tab runs the client.
 * Taking over makes the other tab step aside.
 */
export function boot(steal = false) {
  if (!supported()) return useApp.setState({ phase: "unsupported" })
  navigator.locks
    .request("whispr-client", steal ? { steal: true } : { ifAvailable: true }, async (lock) => {
      if (!lock) return useApp.setState({ phase: "elsewhere" })
      client = await (isApp ? nativeClient() : browserClient())
      connectEvents()
      if (await client.restore()) enterApp()
      else useApp.setState({ phase: "signed-out" })
      // Held until the tab closes or another one takes over.
      await new Promise(() => undefined)
    })
    .catch((error: Error) => {
      client?.stop()
      if (error.name === "AbortError") useApp.setState({ phase: "elsewhere" })
      else {
        console.error(error)
        useApp.setState({ phase: "unsupported" })
      }
    })
}

const PAGE = 60
/** The loaded part of a conversation, oldest first, kept in step with the store. */
export function useMessages(conversationId: string) {
  const [messages, setMessages] = useState<LocalMessage[] | null>(null)
  const [hasMore, setHasMore] = useState(true)

  useEffect(() => {
    let active = true
    setMessages(null)
    setHasMore(true)
    const off = client.on("messages", (event) => {
      if (event.conversationId !== conversationId) return
      setMessages((current) => {
        if (!current) return current
        const gone = new Set([...event.removed, ...event.changed.map((m) => m.id)])
        const oldest = current[0]?.order ?? -Infinity
        const known = new Set(current.map((m) => m.id))
        const relevant = event.changed.filter((m) => m.order >= oldest || known.has(m.id))
        return [...current.filter((m) => !gone.has(m.id)), ...relevant].sort(
          (a, b) => a.order - b.order,
        )
      })
    })
    void client.messages(conversationId, Infinity, PAGE).then((page) => {
      if (!active) return
      setMessages(page.reverse())
      setHasMore(page.length === PAGE)
    })
    return () => {
      active = false
      off()
    }
  }, [conversationId])

  const loadOlder = async () => {
    const oldest = messages?.[0]?.order
    if (oldest === undefined || !hasMore) return
    const page = await client.messages(conversationId, oldest, PAGE)
    setHasMore(page.length === PAGE)
    setMessages((current) => {
      const known = new Set(current?.map((m) => m.id))
      return [...page.reverse().filter((m) => !known.has(m.id)), ...(current ?? [])]
    })
  }
  /** Loads back to a message that may be far above the part on screen. */
  const reach = async (target: LocalMessage) => {
    const oldest = messages?.[0]?.order ?? Infinity
    if (target.order >= oldest) return
    const older: LocalMessage[] = []
    let before = oldest
    while (before > target.order) {
      const page = await client.messages(conversationId, before, PAGE)
      older.push(...page)
      if (page.length < PAGE) break
      before = page.at(-1)!.order
    }
    setMessages((current) => {
      const known = new Set(current?.map((m) => m.id))
      return [...older.reverse().filter((m) => !known.has(m.id)), ...(current ?? [])]
    })
  }
  return { messages, hasMore, loadOlder, reach }
}
