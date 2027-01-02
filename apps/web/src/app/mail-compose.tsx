import { emailAddress, limits, type PublicUser } from "@whispr/protocol"
import { ArrowLeft, AtSign, Lock, LockOpen, Paperclip, Send, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { attempt, client, messageOf, toast, useApp } from "../lib/client.ts"
import { fileSize } from "../lib/format.ts"
import { htmlText } from "../lib/html-text.ts"
import { likelyMeant } from "../lib/mail.ts"
import { readOutgoing, type Outgoing } from "../lib/media.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Name } from "../ui/badges.tsx"
import { Button, ErrorNote, Field, IconButton } from "../ui/kit.tsx"
import { useContacts } from "./dialogs.tsx"
import { MailPage } from "./mail-page.tsx"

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

export const Encryption = ({ outside }: { outside: boolean }) =>
  outside ? (
    <>
      <LockOpen className="size-3 shrink-0" aria-hidden="true" /> Normal email, not end-to-end
      encrypted
    </>
  ) : (
    <>
      <Lock className="size-3 shrink-0" aria-hidden="true" /> End-to-end encrypted
    </>
  )

export function Compose() {
  const navigate = useNavigate()
  const [to, setTo] = useState<PublicUser[]>([])
  const [emails, setEmails] = useState<string[]>([])
  const [subject, setSubject] = useState("")
  const [text, setText] = useState("")
  const [html, setHtml] = useState(false)
  const [preview, setPreview] = useState(false)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const { files, button, list } = useMailFiles()
  // The same mail keeps its id when sending is tried again, so it can't arrive twice.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const id = useMemo(() => crypto.randomUUID(), [to, emails, subject, text, html, files])
  const sent = useRef(false)
  const nobody = to.length + emails.length === 0
  const empty = nobody && !subject && !text

  useEffect(() => {
    void attempt(() => client.mail.draft()).then((draft) => {
      if (draft) {
        setTo(draft.to)
        setEmails(draft.emails ?? [])
        setSubject(draft.subject)
        setText(draft.text)
        setHtml(draft.html ?? false)
      }
      setReady(true)
    })
  }, [])
  useEffect(() => {
    if (!ready) return
    const save = () => {
      if (!sent.current)
        void client.mail.saveDraft(empty ? null : { to, emails, subject, text, html })
    }
    const timer = setTimeout(save, 300)
    return () => {
      clearTimeout(timer)
      save()
    }
  }, [ready, empty, to, emails, subject, text, html])

  async function send() {
    setBusy(true)
    setError(undefined)
    try {
      const body = html
        ? { text: htmlText(text).slice(0, limits.mailChars), html: text }
        : { text: text.trim() }
      const mail = { id, subject: subject.trim(), ...body, files }
      if (emails.length > 0) await client.mail.sendEmail({ ...mail, to: emails })
      else await client.mail.send({ ...mail, to })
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
            <Encryption outside={emails.length > 0} />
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
          <People chosen={to} onChange={setTo} emails={emails} onEmails={setEmails} />
          {emails.length > 0 && (
            <p className="-mt-1 text-sm text-muted">
              This goes out as normal email. This server, the services that carry it and the one
              that receives it can read it.
            </p>
          )}
          <Field
            label="Subject"
            value={subject}
            maxLength={limits.subjectChars}
            onChange={(event) => setSubject(event.target.value)}
          />
          <div className="flex min-h-56 flex-1 flex-col gap-1.5">
            <div className="flex items-center gap-1">
              <label htmlFor="mail-body" className="mr-auto text-sm font-medium">
                Mail
              </label>
              {html && (
                <Button
                  variant={preview ? "secondary" : "ghost"}
                  className="max-md:min-h-11"
                  aria-pressed={preview}
                  onClick={() => setPreview(!preview)}
                >
                  Preview
                </Button>
              )}
              <Button
                variant={html ? "secondary" : "ghost"}
                className="max-md:min-h-11"
                aria-pressed={html}
                onClick={() => {
                  setHtml(!html)
                  setPreview(false)
                }}
              >
                Write HTML
              </Button>
            </div>
            {preview ? (
              <MailPage html={text} title="Preview of your mail" mine />
            ) : (
              <textarea
                id="mail-body"
                value={text}
                maxLength={html ? limits.mailHtmlChars : limits.mailChars}
                placeholder={html ? "<h1>Hello</h1>" : undefined}
                spellCheck={!html}
                onChange={(event) => setText(event.target.value)}
                className={`w-full flex-1 resize-none rounded-lg border bg-surface px-3 py-2.5 text-base leading-relaxed transition-colors placeholder:text-muted hover:border-muted/50 focus:border-muted md:text-sm ${html ? "font-mono" : ""}`}
              />
            )}
          </div>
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
              disabled={nobody || (!text.trim() && !subject.trim() && files.length === 0)}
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
  emails,
  onEmails,
}: {
  chosen: PublicUser[]
  onChange: (people: PublicUser[]) => void
  emails: string[]
  onEmails: (emails: string[]) => void
}) {
  const me = useApp((state) => state.me)!
  const contacts = useContacts()
  const [name, setName] = useState("")
  const [error, setError] = useState<string>()
  const [looking, setLooking] = useState(false)
  const [mistyped, setMistyped] = useState<{ typed: string; meant: string }>()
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

  const mixed =
    "People on Whispr and normal email addresses can't share a mail, because only one of them is encrypted. Send two."
  const full = `A mail can go to ${limits.mailRecipients} people`

  function add(user: PublicUser) {
    if (emails.length > 0) return setError(mixed)
    setName("")
    setError(undefined)
    if (user.id === me.id) return setError("That's you. Saved messages are for notes to yourself.")
    if (chosen.length >= limits.mailRecipients) return setError(full)
    if (!chosen.some((person) => person.id === user.id)) onChange([...chosen, user])
  }
  function addEmail(typed: string, sure = false) {
    setMistyped(undefined)
    if (!me.mail?.sends) {
      return setError("This server can't send to normal email addresses. Use a Whispr username.")
    }
    if (me.mail.addresses.length === 0) {
      return setError("Turn on your own address in Settings, Mail first, so they can answer you.")
    }
    const address = emailAddress.safeParse(typed)
    if (!address.success) return setError(address.error.issues[0]!.message)
    if (chosen.length > 0) return setError(mixed)
    if (emails.length >= limits.mailRecipients) return setError(full)
    const meant = likelyMeant(typed)
    if (meant && !sure) return setMistyped({ typed, meant })
    setName("")
    setError(undefined)
    if (!emails.some((email) => email.toLowerCase() === typed.toLowerCase())) {
      onEmails([...emails, typed])
    }
  }
  async function look() {
    if (!needle || looking) return
    const [username, domain] = needle.split("@")
    if (domain !== undefined && domain !== me.mail?.domain) return addEmail(name.trim())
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
      {chosen.length + emails.length > 0 && (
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
          {emails.map((email) => (
            <li
              key={email}
              className="flex max-w-full animate-pop items-center gap-2 rounded-lg bg-surface py-0.5 pr-0.5 pl-2.5 text-sm"
            >
              <AtSign className="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span className="truncate">{email}</span>
              <IconButton
                label={`Remove ${email}`}
                onClick={() => onEmails(emails.filter((other) => other !== email))}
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
          placeholder={me.mail?.sends ? "Username or email address" : "Username"}
          onChange={(event) => {
            setName(event.target.value)
            setError(undefined)
            setMistyped(undefined)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== ",") return
            event.preventDefault()
            void look()
          }}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          autoFocus={chosen.length + emails.length === 0}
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
      {mistyped && (
        <div role="alert" className="mt-2 text-sm">
          <p className="[overflow-wrap:anywhere]">
            Did you mean <strong className="font-medium">{mistyped.meant}</strong>?
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              variant="primary"
              className="max-md:min-h-11"
              onClick={() => addEmail(mistyped.meant, true)}
            >
              Yes, use that
            </Button>
            <Button className="max-md:min-h-11" onClick={() => addEmail(mistyped.typed, true)}>
              No, keep mine
            </Button>
          </div>
        </div>
      )}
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
