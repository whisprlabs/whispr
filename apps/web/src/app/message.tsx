import type { Conversation, LocalMessage } from "@whispr/sdk"
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock3,
  CornerUpLeft,
  Download,
  FileText,
  Forward,
  Loader2,
  MoreHorizontal,
  Pause,
  Pin,
  Play,
  RotateCw,
  SmilePlus,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { attempt } from "../lib/client.ts"
import {
  clock,
  duration,
  exact,
  fileLabel,
  fileSize,
  nameIn,
  noticeText,
  receiptOf,
  type Receipt,
} from "../lib/format.ts"
import { mediaKind } from "../lib/media-kind.ts"
import { saveFile, useAttachment } from "../lib/media.ts"
import { usePreferences } from "../lib/preferences.ts"
import { richText } from "../lib/rich-text.tsx"
import { Name } from "../ui/badges.tsx"
import { EmojiPicker } from "../ui/emoji-picker.tsx"
import { Avatar } from "../ui/avatar.tsx"
import { IconButton, Menu, RightClick, type MenuItem } from "../ui/kit.tsx"
import { Viewer } from "../ui/viewer.tsx"

/** The last state is the wordmark's full stop: the message has come to rest. */
const RECEIPTS: Record<Receipt, [string, React.ReactNode]> = {
  sending: ["Sending", <Clock3 key="i" />],
  retrying: ["Waiting to retry", <RotateCw key="i" />],
  failed: ["Not sent", <AlertCircle key="i" className="text-danger" />],
  sent: ["Sent", <Check key="i" />],
  delivered: ["Delivered", <CheckCheck key="i" />],
  read: ["Read", <span key="i" className="mx-1 block size-1.5 rounded-full bg-brand" />],
}

export interface MessageRowProps {
  conversation: Conversation
  message: LocalMessage
  meId: string
  /** First of a run by the same person, so it carries the name and picture. */
  first: boolean
  replied?: LocalMessage | undefined
  highlighted?: boolean
  mentions?: ReadonlySet<string>
  /** Springs in from its own side. Decided from its age where this isn't given. */
  arriving?: boolean
  /** Left out where messages are only shown, as on the home page. */
  actions?: {
    items: MenuItem[]
    onReply: () => void
    onReact: (emoji: string) => void
    onJump: (id: string) => void
    onRetry: () => void
  }
}

/** Rows are redrawn when they scroll back into view, and shouldn't arrive twice. */
const shown = new Set<string>()

export function MessageRow(props: MessageRowProps) {
  const { conversation, message, meId, first, replied, highlighted, mentions, actions } = props
  const compact = usePreferences((state) => state.density === "compact")
  const receipt = receiptOf(message, conversation, meId)
  // What was already there when this row was drawn stays still. Scrolling is not news.
  const [start] = useState(() => ({
    receipt,
    reactions: new Set(Object.keys(message.reactions)),
    fresh: props.arriving ?? (Date.now() - message.at < 2500 && !shown.has(message.id)),
  }))
  useEffect(() => void shown.add(message.id), [message.id])
  if (message.notice) {
    return (
      <p className="px-6 py-2 text-center text-xs text-muted">
        {noticeText(conversation, message.notice, meId)}
      </p>
    )
  }
  const own = message.senderId === meId
  const grouped = conversation.detail.kind === "group" && !own
  const author = conversation.detail.members.find((m) => m.user.id === message.senderId)?.user
  const [receiptLabel, receiptIcon] = RECEIPTS[receipt]
  const bare = message.file && mediaKind(message.file.mime) === "image" && !message.body
  const live = actions && !message.deleted

  const bubble = (
    <div
      className={`min-w-0 max-w-full rounded-xl text-[0.9375rem] leading-[1.4] border md:text-sm ${own ? `border-(--own-line) bg-own text-own-text [--brand-text:var(--own-text)] [--brand:var(--own-accent)] [--on-brand:var(--own-on-accent)] [--shade:var(--own-shade)] origin-bottom-right` : "origin-bottom-left border-surface bg-surface"} ${start.fresh ? "animate-arrive" : ""} ${first ? (own ? "rounded-tr-sm" : "rounded-tl-sm") : ""} ${bare ? "p-1" : compact ? "px-2.5 py-1" : "px-3 py-1.5"} ${highlighted ? "outline-2 outline-brand" : ""}`}
    >
      {grouped && first && (
        <div className={`text-xs font-medium text-muted ${bare ? "px-2 pt-1" : ""}`}>
          {author ? <Name user={author} /> : "Someone who left"}
        </div>
      )}
      {message.forwarded && (
        <p className="flex items-center gap-1 text-xs opacity-75">
          <Forward className="size-3" aria-hidden="true" /> Forwarded
        </p>
      )}
      {message.replyTo && (
        <button
          type="button"
          disabled={!replied || !actions}
          onClick={() => replied && actions?.onJump(replied.id)}
          className="my-0.5 block w-full rounded-md bg-shade px-2 py-1 transition-opacity hover:opacity-80 text-left text-xs disabled:cursor-default"
        >
          <span className="block font-medium">
            {replied ? nameIn(conversation, replied.senderId, meId) : "Reply"}
          </span>
          <span className="line-clamp-1 opacity-75">
            {replied
              ? replied.deleted
                ? "Message deleted"
                : replied.body || fileLabel(replied)
              : "The original isn't on this device"}
          </span>
        </button>
      )}
      {message.file && <FileBody message={message} own={own} />}
      {message.deleted ? (
        <p className="italic opacity-75">Message deleted</p>
      ) : (
        message.body && (
          <div dir="auto" className="break-words whitespace-pre-wrap">
            {richText(message.body, mentions)}
          </div>
        )
      )}
      <p
        className={`flex items-center justify-end gap-1 text-[0.6875rem] ${own ? "text-own-muted" : "text-muted"} ${bare ? "px-2 pb-0.5" : ""}`}
      >
        {message.pinned && <Pin className="size-3" aria-label="Pinned" />}
        {message.expiresAt && <Clock3 className="size-3" aria-label="Disappearing" />}
        {message.editedAt && !message.deleted && <span>Edited</span>}
        <time dateTime={new Date(message.at).toISOString()} title={exact.format(message.at)}>
          {clock(message.at)}
        </time>
        {own && (
          <span
            role="img"
            aria-label={receiptLabel}
            title={receiptLabel}
            key={receipt}
            className={`[&_svg]:size-3.5 ${receipt === start.receipt ? "" : "animate-land"}`}
          >
            {receiptIcon}
          </span>
        )}
      </p>
    </div>
  )

  return (
    <article
      aria-label={`${own ? "You" : (author?.displayName ?? "Someone who left")}, ${clock(message.at)}`}
      className={`group flex gap-2 px-3 md:px-5 ${own ? "flex-row-reverse" : ""} ${first ? (compact ? "pt-1.5" : "pt-3") : "pt-0.5"}`}
    >
      {grouped &&
        (first ? (
          <Avatar user={author} size="size-8 text-xs" />
        ) : (
          <span className="w-8 shrink-0" />
        ))}
      <div
        className={`flex min-w-0 max-w-[82%] flex-col md:max-w-[70%] ${own ? "items-end" : "items-start"}`}
      >
        {live ? <RightClick items={actions.items}>{bubble}</RightClick> : bubble}
        {Object.keys(message.reactions).length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {Object.entries(message.reactions).map(([emoji, people]) => {
              const mine = people.includes(meId)
              const names = people.map((id) => nameIn(conversation, id, meId)).join(", ")
              return (
                <button
                  key={emoji}
                  type="button"
                  disabled={!live}
                  aria-pressed={mine}
                  aria-label={`${emoji} from ${names}`}
                  title={names}
                  onClick={() => actions?.onReact(emoji)}
                  data-emoji={emoji}
                  className={`press flex h-7 items-center gap-1 rounded-full border px-2 text-xs disabled:cursor-default max-md:h-9 ${start.reactions.has(emoji) ? "" : `animate-bump ${mine ? "drift" : ""}`} ${mine ? "border-brand bg-surface" : "bg-surface hover:bg-raised"}`}
                >
                  {emoji}
                  {people.length > 1 && <span>{people.length}</span>}
                </button>
              )
            })}
          </div>
        )}
        {message.status === "failed" && (
          <p className="mt-1 flex items-center gap-2 text-xs text-danger">
            {message.error ?? "Not sent."}
            {actions && (
              <button
                type="button"
                onClick={actions.onRetry}
                className="min-h-9 underline underline-offset-2"
              >
                Try again
              </button>
            )}
          </p>
        )}
      </div>
      {live && (
        <div className="flex translate-y-1 self-center opacity-0 transition-[translate,opacity] duration-300 ease-(--spring) group-hover:translate-y-0 group-hover:opacity-100 focus-within:translate-y-0 focus-within:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:hidden">
          <EmojiPicker onPick={actions.onReact}>
            <IconButton label="React" className="!size-8 [&_svg]:!size-4">
              <SmilePlus aria-hidden="true" />
            </IconButton>
          </EmojiPicker>
          <IconButton label="Reply" onClick={actions.onReply} className="!size-8 [&_svg]:!size-4">
            <CornerUpLeft aria-hidden="true" />
          </IconButton>
          <Menu items={actions.items}>
            <IconButton label="More actions" className="!size-8 [&_svg]:!size-4">
              <MoreHorizontal aria-hidden="true" />
            </IconButton>
          </Menu>
        </div>
      )}
    </article>
  )
}

function FileBody({ message, own }: { message: LocalMessage; own: boolean }) {
  const file = message.file!
  const kind = mediaKind(file.mime)
  if (kind === "image") return <ImageBody message={message} />
  if (kind === "audio") return <AudioBody message={message} />
  if (kind === "video") return <VideoBody message={message} />
  return (
    <div className="flex items-center gap-3 py-1">
      <span
        className={`grid size-10 shrink-0 place-items-center rounded-lg ${own ? "bg-shade" : "bg-raised"}`}
      >
        <FileText className="size-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{file.name}</span>
        <span className="text-xs opacity-75">{fileSize(file.size)}</span>
      </span>
      <SaveButton message={message} />
    </div>
  )
}

function SaveButton({ message }: { message: LocalMessage }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      aria-label={`Save ${message.file!.name}`}
      title="Save"
      disabled={busy}
      className="grid size-10 shrink-0 press place-items-center rounded-lg hover:bg-shade"
      onClick={async () => {
        setBusy(true)
        await attempt(() => saveFile(message.file!))
        setBusy(false)
      }}
    >
      {busy ? (
        <Loader2 className="size-5 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="size-5" aria-hidden="true" />
      )}
    </button>
  )
}

const Missing = ({ children }: { children: string }) => (
  <p className="max-w-60 p-3 text-xs opacity-75">{children}</p>
)

function ImageBody({ message }: { message: LocalMessage }) {
  const file = message.file!
  const { url, error } = useAttachment(file, true)
  const [open, setOpen] = useState(false)
  if (error) return <Missing>{`${file.name}: ${error}`}</Missing>
  const { width = 320, height = 240 } = file
  const shown = Math.min(320, width, (360 * width) / height)
  return (
    <>
      <button
        type="button"
        aria-label={`Open ${file.name}`}
        disabled={!url}
        onClick={() => setOpen(true)}
        className="block max-w-full overflow-hidden rounded-lg bg-raised"
        style={{ width: shown, aspectRatio: `${width} / ${height}` }}
      >
        {url && (
          <img
            src={url}
            alt={file.name}
            width={width}
            height={height}
            className="size-full animate-fade object-cover transition-transform duration-500 ease-(--settle) hover:scale-105"
          />
        )}
      </button>
      {open && url && <Viewer url={url} file={file} onClose={() => setOpen(false)} />}
    </>
  )
}

function VideoBody({ message }: { message: LocalMessage }) {
  const file = message.file!
  const [wanted, setWanted] = useState(false)
  const { url, progress, error } = useAttachment(file, wanted)
  if (error) return <Missing>{`${file.name}: ${error}`}</Missing>
  if (url) {
    return (
      <video
        src={url}
        controls
        autoPlay
        width={320}
        height={240}
        className="aspect-4/3 max-w-full rounded-lg"
      >
        <track kind="captions" />
      </video>
    )
  }
  return (
    <button
      type="button"
      onClick={() => setWanted(true)}
      disabled={wanted}
      className="flex aspect-4/3 w-72 max-w-full flex-col items-center justify-center gap-2 rounded-lg bg-black/20 text-sm"
    >
      <Play className="size-7" aria-hidden="true" />
      {wanted ? `Loading ${Math.round(progress * 100)}%` : `Play video, ${fileSize(file.size)}`}
    </button>
  )
}

function AudioBody({ message }: { message: LocalMessage }) {
  const file = message.file!
  const { url, error } = useAttachment(file, true)
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const [measured, setMeasured] = useState(file.duration ?? 0)
  if (error) return <Missing>{error}</Missing>
  return (
    <div className="flex w-60 max-w-full items-center gap-2 py-1">
      <audio
        ref={audio}
        src={url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setAt(0)}
        onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
        onLoadedMetadata={({ currentTarget }) => {
          // Recordings made by a browser often report an infinite length.
          if (Number.isFinite(currentTarget.duration)) setMeasured(currentTarget.duration)
        }}
      />
      <button
        type="button"
        aria-label={playing ? "Pause" : `Play ${file.voice ? "voice message" : file.name}`}
        disabled={!url}
        onClick={() => {
          if (playing) audio.current?.pause()
          else void attempt(async () => audio.current?.play())
        }}
        className="press grid size-10 shrink-0 place-items-center rounded-full bg-brand text-on-brand hover:scale-110 disabled:opacity-50"
      >
        {playing ? (
          <Pause className="size-4 fill-current" aria-hidden="true" />
        ) : (
          <Play className="size-4 fill-current" aria-hidden="true" />
        )}
      </button>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={measured || 1}
        step={0.1}
        value={at}
        onChange={(event) => {
          if (audio.current) audio.current.currentTime = Number(event.target.value)
        }}
        className="h-1 min-w-0 flex-1 accent-brand"
      />
      <span className="w-9 text-right text-xs tabular-nums">
        {duration(playing ? at : measured)}
      </span>
    </div>
  )
}
