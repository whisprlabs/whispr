import { limits, type PublicUser } from "@whispr/protocol"
import { ArrowLeft, Lock, Paperclip, Send, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { attempt, client, messageOf, toast, useApp } from "../lib/client.ts"
import { fileSize } from "../lib/format.ts"
import { readOutgoing, type Outgoing } from "../lib/media.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Name } from "../ui/badges.tsx"
import { Button, ErrorNote, Field, IconButton } from "../ui/kit.tsx"
import { useContacts } from "./dialogs.tsx"

/** Files picked for a mail, the button that picks them, and the list of what was picked. */
export function useMailFiles() {
  const [files, setFiles] = useState<Outgoing[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const button = (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="Files to attach"
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])]
          event.target.value = ""
          void attempt(async () => {
            const all = [...files, ...(await Promise.all(picked.map(readOutgoing)))]
            if (all.length > limits.mailFiles) throw new Error("A mail can have 20 files")
            if (all.reduce((sum, file) => sum + file.data.length, 0) > limits.mailBytes) {
              throw new Error("The files in a mail can be 25 MB together")
            }
            setFiles(all)
          })
        }}
      />
      <IconButton label="Attach files" onClick={() => picker.current?.click()}>
        <Paperclip aria-hidden="true" />
      </IconButton>
    </>
  )
  const list = files.length > 0 && (
    <ul aria-label="Attached files" className="flex flex-wrap gap-2">
      {files.map((file, index) => (
        <li
          key={index}
          className="flex max-w-full animate-pop items-center gap-2 rounded-lg border py-0.5 pr-0.5 pl-3 text-sm"
        >
          <span className="truncate">{file.name}</span>
          <span className="shrink-0 text-xs text-muted">{fileSize(file.data.length)}</span>
          <IconButton
            label={`Remove ${file.name}`}
            onClick={() => setFiles(files.filter((_, at) => at !== index))}
          >
            <X aria-hidden="true" />
          </IconButton>
        </li>
      ))}
    </ul>
  )
  return { files, clear: () => setFiles([]), button, list }
}

export function Compose() {
  const navigate = useNavigate()
  const [to, setTo] = useState<PublicUser[]>([])
  const [subject, setSubject] = useState("")
  const [text, setText] = useState("")
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const { files, button, list } = useMailFiles()
  // The same mail keeps its id when sending is tried again, so it can't arrive twice.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const id = useMemo(() => crypto.randomUUID(), [to, subject, text, files])
  const sent = useRef(false)
  const empty = to.length === 0 && !subject && !text

  useEffect(() => {
    void attempt(() => client.mail.draft()).then((draft) => {
      if (draft) {
        setTo(draft.to)
        setSubject(draft.subject)
        setText(draft.text)
      }
      setReady(true)
    })
  }, [])
  useEffect(() => {
    if (!ready) return
    const save = () => {
      if (!sent.current) void client.mail.saveDraft(empty ? null : { to, subject, text })
    }
    const timer = setTimeout(save, 300)
    return () => {
      clearTimeout(timer)
      save()
    }
  }, [ready, empty, to, subject, text])

  async function send() {
    setBusy(true)
    setError(undefined)
    try {
      await client.mail.send({ id, to, subject: subject.trim(), text: text.trim(), files })
      sent.current = true
      await client.mail.saveDraft(null)
      toast("Mail sent")
      void navigate(`/mail/${id}`, { replace: true })
    } catch (cause) {
      setError(messageOf(cause))
      setBusy(false)
    }
  }
  function discard() {
    sent.current = true
    void client.mail.saveDraft(null)
    void navigate("/mail")
  }

  return (
    <section aria-label="New mail" className="flex h-full animate-enter flex-col">
      <header className="flex min-h-14 items-center gap-1 border-b px-2 pt-[env(safe-area-inset-top)] md:pl-5">
        <IconButton
          label="Back to mail"
          className="md:hidden"
          onClick={() => void navigate("/mail")}
        >
          <ArrowLeft aria-hidden="true" />
        </IconButton>
        <div>
          <h2 className="text-sm font-semibold">New mail</h2>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <Lock className="size-3 shrink-0" aria-hidden="true" /> End-to-end encrypted
          </p>
        </div>
      </header>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <div className="flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto px-4 py-5 md:px-5">
          <People chosen={to} onChange={setTo} />
          <Field
            label="Subject"
            value={subject}
            maxLength={limits.subjectChars}
            onChange={(event) => setSubject(event.target.value)}
          />
          <label className="flex min-h-48 flex-1 flex-col gap-1.5 text-sm font-medium">
            Mail
            <textarea
              value={text}
              maxLength={limits.mailChars}
              onChange={(event) => setText(event.target.value)}
              className="w-full flex-1 resize-none rounded-lg border bg-surface px-3 py-2.5 text-base leading-relaxed font-normal transition-colors hover:border-muted/50 focus:border-muted md:text-sm"
            />
          </label>
          {list}
          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
        <footer className="border-t pb-[env(safe-area-inset-bottom)]">
          <div className="flex w-full max-w-3xl items-center gap-2 px-2 py-2 md:px-5">
            {button}
            <Button variant="ghost" className="mr-auto max-md:min-h-11" onClick={discard}>
              Discard
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="max-md:min-h-11"
              busy={busy}
              disabled={to.length === 0 || (!text.trim() && !subject.trim() && files.length === 0)}
            >
              {!busy && <Send className="size-4" aria-hidden="true" />}
              Send mail
            </Button>
          </div>
        </footer>
      </form>
    </section>
  )
}

function People({
  chosen,
  onChange,
}: {
  chosen: PublicUser[]
  onChange: (people: PublicUser[]) => void
}) {
  const me = useApp((state) => state.me)!
  const contacts = useContacts()
  const [name, setName] = useState("")
  const [error, setError] = useState<string>()
  const [looking, setLooking] = useState(false)
  const needle = name.trim().replace(/^@/, "").toLowerCase()
  const suggested = needle
    ? (contacts.data ?? [])
        .map(({ user }) => user)
        .filter(
          (user) =>
            !chosen.some((person) => person.id === user.id) &&
            `${user.username} ${user.displayName}`.toLowerCase().includes(needle),
        )
        .slice(0, 5)
    : []

  function add(user: PublicUser) {
    setName("")
    setError(undefined)
    if (user.id === me.id) return setError("That's you. Saved messages are for notes to yourself.")
    if (chosen.length >= limits.mailRecipients) return setError("A mail can go to 20 people")
    if (!chosen.some((person) => person.id === user.id)) onChange([...chosen, user])
  }
  async function look() {
    if (!needle || looking) return
    const [username, domain] = needle.split("@")
    if (domain !== undefined && domain !== me.mail?.domain) {
      return setError("Whispr Mail can't send to normal email addresses. Use a Whispr username.")
    }
    setLooking(true)
    try {
      add(await client.api.lookup(username!))
    } catch (cause) {
      setError(messageOf(cause))
    }
    setLooking(false)
  }

  return (
    <div>
      {chosen.length > 0 && (
        <ul aria-label="Recipients" className="mb-3 flex flex-wrap gap-2">
          {chosen.map((user) => (
            <li
              key={user.id}
              className="flex max-w-full animate-pop items-center gap-2 rounded-lg bg-surface py-0.5 pr-0.5 pl-2 text-sm"
            >
              <Avatar user={user} size="size-6 text-[0.6875rem]" />
              <span className="truncate">{user.displayName}</span>
              <span className="truncate text-xs text-muted">@{user.username}</span>
              <IconButton
                label={`Remove ${user.displayName}`}
                onClick={() => onChange(chosen.filter((person) => person.id !== user.id))}
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-start gap-2">
        <Field
          label="To"
          className="min-w-0 flex-1"
          value={name}
          placeholder="Username"
          onChange={(event) => {
            setName(event.target.value)
            setError(undefined)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== ",") return
            event.preventDefault()
            void look()
          }}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          autoFocus={chosen.length === 0}
          error={error}
        />
        <Button
          className="mt-[1.625rem] h-11 md:h-10"
          busy={looking}
          disabled={!needle}
          onClick={() => void look()}
        >
          Add
        </Button>
      </div>
      {suggested.length > 0 && (
        <ul aria-label="Matching contacts" className="mt-1.5 rounded-lg border p-1">
          {suggested.map((user) => (
            <li key={user.id}>
              <button
                type="button"
                onClick={() => add(user)}
                className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 text-left hover:bg-surface"
              >
                <Avatar user={user} size="size-7 text-[0.6875rem]" />
                <Name user={user} className="text-sm" />
                <span className="truncate text-xs text-muted">@{user.username}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
