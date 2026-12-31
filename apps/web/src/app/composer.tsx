import type { Conversation, LocalMessage } from "@whispr/sdk"
import { Mic, Paperclip, SendHorizontal, Smile, Trash2, X } from "lucide-react"
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
} from "react"
import { flushSync } from "react-dom"
import { attempt, client, messageOf, toast } from "../lib/client.ts"
import { duration, fileLabel, fileSize, nameIn } from "../lib/format.ts"
import { readOutgoing, type Outgoing } from "../lib/media.ts"
import { usePreferences } from "../lib/preferences.ts"
import { EmojiPicker } from "../ui/emoji-picker.tsx"
import { Avatar } from "../ui/avatar.tsx"
import { Name } from "../ui/badges.tsx"
import { Speaking } from "../ui/motion.tsx"
import { IconButton } from "../ui/kit.tsx"

interface Pending {
  key: string
  file: Outgoing
  progress: number | null
  error?: string
  abort: AbortController
}
export interface ComposerHandle {
  addFiles: (files: Iterable<File>) => void
  focus: () => void
}

export function Composer({
  ref,
  conversation,
  meId,
  replyTo,
  editing,
  onDone,
  onEditLast,
  onSent,
}: {
  ref: Ref<ComposerHandle>
  conversation: Conversation
  meId: string
  replyTo: LocalMessage | null
  editing: LocalMessage | null
  onDone: () => void
  onEditLast: () => void
  onSent: () => void
}) {
  const { id } = conversation
  const enterSends = usePreferences((state) => state.enterSends)
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(conversation.settings.draft)
  const [pending, setPending] = useState<Pending[]>([])
  const [caret, setCaret] = useState(0)
  const [choice, setChoice] = useState(0)
  const lastTyping = useRef(0)
  const draft = useRef(text)

  const patch = (key: string, change: Partial<Pending>) =>
    setPending((all) => all.map((item) => (item.key === key ? { ...item, ...change } : item)))

  async function addFiles(files: Iterable<File>) {
    for (const file of files) {
      const read = await attempt(() => readOutgoing(file))
      if (!read) continue
      const item = {
        key: crypto.randomUUID(),
        file: read,
        progress: null,
        abort: new AbortController(),
      }
      setPending((all) => [...all, item].slice(0, 10))
    }
    input.current?.focus()
  }
  useImperativeHandle(ref, () => ({
    addFiles: (files) => void addFiles(files),
    focus: () => input.current?.focus(),
  }))

  useEffect(() => {
    if (editing) setText(editing.body)
    if (editing || replyTo) input.current?.focus()
  }, [editing, replyTo])

  useEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = "auto"
    box.style.height = `${box.scrollHeight}px`
  }, [text])

  // Drafts are saved shortly after typing stops, and at once when the conversation is left.
  useEffect(() => {
    if (editing) return
    draft.current = text
    const timer = setTimeout(() => void client.setLocal(id, { draft: text }), 400)
    return () => clearTimeout(timer)
  }, [text, id, editing])
  useEffect(
    () => () => {
      if (client.conversations.get(id)?.settings.draft !== draft.current) {
        void client.setLocal(id, { draft: draft.current })
      }
    },
    [id],
  )

  const people = conversation.detail.members.filter((m) => m.user.id !== meId)
  const at =
    conversation.detail.kind === "group" ? /(?:^|\s)@(\w*)$/.exec(text.slice(0, caret)) : null
  const suggestions = at
    ? people
        .filter(({ user }) =>
          ` ${user.username} ${user.displayName}`
            .toLowerCase()
            .includes(` ${at[1]!.toLowerCase()}`),
        )
        .slice(0, 5)
    : []
  const chosen = suggestions[Math.min(choice, suggestions.length - 1)]

  function insert(value: string, replace = 0) {
    const box = input.current!
    const start = box.selectionStart - replace
    const end = start + value.length
    // Synchronous, so a key pressed right after this lands behind the inserted text.
    flushSync(() => {
      setText(text.slice(0, start) + value + text.slice(box.selectionEnd))
      setCaret(end)
    })
    box.setSelectionRange(end, end)
    // The emoji picker hands focus back to its button as it closes.
    setTimeout(() => box.focus())
  }
  const mention = (username: string) => insert(`@${username} `, at![1]!.length + 1)

  async function upload(item: Pending, caption: string, reply: string | undefined) {
    patch(item.key, { progress: 0, error: "" })
    try {
      await client.sendFile(id, item.file, {
        caption,
        replyTo: reply,
        signal: item.abort.signal,
        onProgress: (progress) => patch(item.key, { progress }),
      })
      setPending((all) => all.filter(({ key }) => key !== item.key))
      onSent()
      return true
    } catch (error) {
      if (!item.abort.signal.aborted) patch(item.key, { progress: null, error: messageOf(error) })
      return false
    }
  }

  async function send() {
    const body = text.trim()
    if (editing) {
      if (body && body !== editing.body) void attempt(() => client.edit(editing, body))
      setText("")
      return onDone()
    }
    const files = pending.filter((item) => item.progress === null)
    if (!body && files.length === 0) return
    const reply = replyTo?.id
    setText("")
    draft.current = ""
    onDone()
    if (files.length === 0) {
      await attempt(() => client.sendText(id, body, reply))
      return onSent()
    }
    for (const [index, item] of files.entries()) {
      const sent = await upload(item, index === 0 ? body : "", index === 0 ? reply : undefined)
      // The caption goes back to the box rather than getting lost with the failed file.
      if (!sent && index === 0 && body) setText((current) => current || body)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return
    if (chosen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        const step = event.key === "ArrowDown" ? 1 : suggestions.length - 1
        return setChoice((choice + step) % suggestions.length)
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault()
        return mention(chosen.user.username)
      }
    }
    if (event.key === "Escape" && (editing || replyTo)) {
      event.stopPropagation()
      if (editing) setText("")
      return onDone()
    }
    if (event.key === "ArrowUp" && !text) {
      event.preventDefault()
      return onEditLast()
    }
    const modifier = event.ctrlKey || event.metaKey
    if (event.key === "Enter" && !event.shiftKey && (enterSends || modifier)) {
      event.preventDefault()
      void send()
    }
    if (modifier && (event.key === "b" || event.key === "i")) {
      event.preventDefault()
      const box = event.currentTarget
      const mark = event.key === "b" ? "**" : "*"
      insert(mark + text.slice(box.selectionStart, box.selectionEnd) + mark)
    }
  }

  function onPaste(event: ClipboardEvent) {
    if (event.clipboardData.files.length === 0) return
    event.preventDefault()
    void addFiles([...event.clipboardData.files])
  }

  const context = editing ?? replyTo
  const canSend = text.trim() !== "" || pending.some((item) => item.progress === null)
  return (
    <div className="relative border-t pb-[env(safe-area-inset-bottom)]">
      {suggestions.length > 0 && (
        <ul
          id="mentions"
          role="listbox"
          aria-label="People to mention"
          className="absolute bottom-full left-3 mb-2 w-64 rounded-lg border bg-surface p-1 shadow-xl shadow-black/40"
        >
          {suggestions.map(({ user }) => (
            <li
              key={user.id}
              id={`mention-${user.id}`}
              role="option"
              aria-selected={user.id === chosen?.user.id}
              onPointerDown={(event) => {
                event.preventDefault()
                mention(user.username)
              }}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 text-sm aria-selected:bg-raised"
            >
              <Avatar user={user} size="size-7 text-xs" />
              <Name user={user} />
              <span className="truncate text-muted">@{user.username}</span>
            </li>
          ))}
        </ul>
      )}
      {context && (
        <div className="flex animate-enter items-center gap-3 border-b py-1 pr-2 pl-5 text-sm">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-brand-text">
              {editing ? "Editing" : `Replying to ${nameIn(conversation, context.senderId, meId)}`}
            </p>
            <p className="truncate text-muted">{context.body || fileLabel(context)}</p>
          </div>
          <IconButton
            label="Cancel"
            onClick={() => {
              if (editing) setText("")
              onDone()
            }}
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
      )}
      {pending.length > 0 && (
        <ul className="max-h-48 overflow-y-auto border-b px-3 py-1">
          {pending.map((item) => (
            <li key={item.key} className="flex animate-enter items-center gap-3 py-1 text-sm">
              <div className="min-w-0 flex-1 pl-2">
                <p className="truncate">{item.file.name}</p>
                <p className={`text-xs ${item.error ? "text-danger" : "text-muted"}`}>
                  {item.error ||
                    (item.progress === null
                      ? fileSize(item.file.data.length)
                      : `Encrypted, uploading ${Math.round(item.progress * 100)}%`)}
                </p>
                {item.progress !== null && (
                  <progress
                    aria-label={`Uploading ${item.file.name}`}
                    value={item.progress}
                    className="block h-1 w-full accent-brand"
                  />
                )}
              </div>
              <IconButton
                label={item.progress === null ? "Remove" : "Cancel upload"}
                onClick={() => {
                  item.abort.abort()
                  setPending((all) => all.filter(({ key }) => key !== item.key))
                }}
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-1 p-2">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Files to attach"
          onChange={(event) => {
            void addFiles([...(event.target.files ?? [])])
            event.target.value = ""
          }}
        />
        {!editing && (
          <IconButton label="Attach files" onClick={() => picker.current?.click()}>
            <Paperclip aria-hidden="true" />
          </IconButton>
        )}
        <textarea
          ref={input}
          rows={1}
          dir="auto"
          aria-label="Message"
          aria-controls={suggestions.length > 0 ? "mentions" : undefined}
          aria-activedescendant={chosen ? `mention-${chosen.user.id}` : undefined}
          placeholder="Message"
          maxLength={8000}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setCaret(event.target.selectionStart)
            setChoice(0)
            if (Date.now() - lastTyping.current > 3000 && event.target.value) {
              lastTyping.current = Date.now()
              client.typing(id)
            }
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="max-h-[35dvh] min-h-11 min-w-0 flex-1 resize-none rounded-lg border bg-surface px-3 py-2.5 transition-colors hover:border-muted/50 focus:border-muted text-base leading-normal placeholder:text-muted md:min-h-10 md:text-sm"
        />
        <EmojiPicker onPick={(emoji) => insert(emoji)}>
          <IconButton label="Emoji">
            <Smile aria-hidden="true" />
          </IconButton>
        </EmojiPicker>
        {canSend || editing ? (
          <IconButton
            label={editing ? "Save" : "Send"}
            onClick={() => void send()}
            disabled={!canSend}
            className="animate-bump !bg-brand !text-on-brand hover:!bg-brand-hover"
          >
            <SendHorizontal aria-hidden="true" />
          </IconButton>
        ) : (
          <Recorder conversationId={id} replyTo={replyTo?.id} onSent={() => (onDone(), onSent())} />
        )}
      </div>
    </div>
  )
}

const VOICE_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
const MAX_SECONDS = 900

function Recorder({
  conversationId,
  replyTo,
  onSent,
}: {
  conversationId: string
  replyTo: string | undefined
  onSent: () => void
}) {
  const [seconds, setSeconds] = useState<number | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const keep = useRef(false)

  useEffect(() => {
    if (seconds === null) return
    if (seconds >= MAX_SECONDS) finish(true)
    const timer = setTimeout(() => setSeconds(seconds + 1), 1000)
    return () => clearTimeout(timer)
  }, [seconds])
  useEffect(() => () => finish(false), [])

  function finish(send: boolean) {
    keep.current = send
    if (recorder.current?.state === "recording") recorder.current.stop()
  }

  async function start() {
    const mime = VOICE_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
    if (!mime) return toast("This browser can't record audio", "error")
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      return toast("Whispr needs microphone access to record a voice message", "error")
    }
    const chunks: Blob[] = []
    const started = Date.now()
    const active = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 })
    recorder.current = active
    active.ondataavailable = (event) => chunks.push(event.data)
    active.onstop = () => {
      for (const track of stream.getTracks()) track.stop()
      setSeconds(null)
      if (!keep.current) return
      void attempt(async () => {
        const type = mime.split(";")[0]!
        await client.sendFile(
          conversationId,
          {
            name: `voice.${type.split("/")[1]}`,
            mime: type,
            data: new Uint8Array(await new Blob(chunks).arrayBuffer()),
            duration: (Date.now() - started) / 1000,
            voice: true,
          },
          { replyTo },
        )
        onSent()
      })
    }
    active.start()
    setSeconds(0)
  }

  if (seconds === null) {
    return (
      <IconButton label="Record a voice message" onClick={() => void start()}>
        <Mic aria-hidden="true" />
      </IconButton>
    )
  }
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Recording">
      <span className="flex items-center gap-2 px-2 text-sm tabular-nums">
        <Speaking className="h-4 text-brand-text" />
        {duration(seconds)}
      </span>
      <IconButton label="Discard recording" onClick={() => finish(false)}>
        <Trash2 aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Send voice message"
        onClick={() => finish(true)}
        className="animate-bump !bg-brand !text-on-brand hover:!bg-brand-hover"
      >
        <SendHorizontal aria-hidden="true" />
      </IconButton>
    </div>
  )
}
