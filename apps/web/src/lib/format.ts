import type { Conversation, LocalMessage, Notice } from "@whispr/sdk"

export const peerOf = (conversation: Conversation, meId: string) =>
  conversation.detail.kind === "dm"
    ? conversation.detail.members.find((member) => member.user.id !== meId)?.user
    : undefined

export function titleOf(conversation: Conversation, meId: string): string {
  const { kind, members } = conversation.detail
  if (kind === "self") return "Saved messages"
  if (kind === "dm") return peerOf(conversation, meId)?.displayName ?? "Deleted account"
  if (conversation.settings.name) return conversation.settings.name
  const others = members.filter((m) => m.user.id !== meId).map((m) => m.user.displayName)
  return others.slice(0, 3).join(", ") || "Empty group"
}

export const nameIn = (conversation: Conversation, userId: string, meId: string) =>
  userId === meId
    ? "You"
    : (conversation.detail.members.find((m) => m.user.id === userId)?.user.displayName ??
      "Someone who left")

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" })
const longWeekday = new Intl.DateTimeFormat(undefined, { weekday: "long" })
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" })
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "long" })
export const exact = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0)
export const sameDay = (a: number, b: number) => startOfDay(a) === startOfDay(b)
const daysBefore = (at: number, now: number) =>
  Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000)

export const clock = (at: number) => time.format(at)
export function relative(at: number, now = Date.now()): string {
  const days = daysBefore(at, now)
  if (days <= 0) return clock(at)
  return days < 7 ? weekday.format(at) : day.format(at)
}
export function dayLabel(at: number, now = Date.now()): string {
  const days = daysBefore(at, now)
  if (days <= 0) return "Today"
  if (days === 1) return "Yesterday"
  return days < 7 ? longWeekday.format(at) : full.format(at)
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
export const duration = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`

export const TIMERS: [number | null, string][] = [
  [null, "Off"],
  [300, "5 minutes"],
  [3600, "1 hour"],
  [86_400, "1 day"],
  [604_800, "1 week"],
  [2_592_000, "30 days"],
]
export const timerLabel = (seconds: number | null) =>
  TIMERS.find(([value]) => value === seconds)?.[1] ?? `${seconds} seconds`

const list = new Intl.ListFormat(undefined, { type: "conjunction" })
export function noticeText(conversation: Conversation, notice: Notice, meId: string): string {
  const name = (id: string) => nameIn(conversation, id, meId)
  switch (notice.type) {
    case "added":
      return notice.by && !notice.userIds.includes(notice.by)
        ? `${name(notice.by)} added ${list.format(notice.userIds.map(name))}`
        : `${list.format(notice.userIds.map(name))} joined`
    case "removed":
    case "left":
      return `${list.format(notice.userIds.map(name))} left the group`
    case "renamed":
      return `${name(notice.by)} named the group ${notice.name}`
    case "timer":
      return notice.expiresIn === null
        ? `${name(notice.by)} turned off disappearing messages`
        : `${name(notice.by)} set messages to disappear after ${timerLabel(notice.expiresIn)}`
    case "keys-changed":
      return `${name(notice.userId)} is using a new device. Check your safety number.`
    case "unreadable":
      return "A message couldn't be decrypted"
    case "history-gap":
      return "This device was away too long. Some messages are missing here."
  }
}

export function previewOf(conversation: Conversation, meId: string): string {
  const { last } = conversation
  if (!last) return conversation.left ? "You left" : "No messages yet"
  if (last.notice) return noticeText(conversation, last.notice, meId)
  const text = last.deleted ? "Message deleted" : last.body.replace(/\s+/g, " ") || fileLabel(last)
  if (last.senderId === meId) return `You: ${text}`
  return conversation.detail.kind === "group"
    ? `${nameIn(conversation, last.senderId, meId)}: ${text}`
    : text
}
export function fileLabel({ file }: Pick<LocalMessage, "file">): string {
  if (!file) return ""
  if (file.voice) return "Voice message"
  if (file.mime.startsWith("image/")) return "Photo"
  if (file.mime.startsWith("video/")) return "Video"
  return file.name
}

export type Receipt = "sending" | "retrying" | "failed" | "sent" | "delivered" | "read"
export function receiptOf(
  message: LocalMessage,
  conversation: Conversation,
  meId: string,
): Receipt {
  if (message.status !== "sent") return message.status
  const others = conversation.detail.members.filter((m) => m.user.id !== meId)
  const seq = message.seq ?? Infinity
  if (others.length === 0) return "sent"
  if (others.every((m) => m.readSeq >= seq)) return "read"
  return others.every((m) => m.deliveredSeq >= seq) ? "delivered" : "sent"
}
