import { limits, type Me } from "@whispr/protocol"
import type { Mail } from "@whispr/sdk"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, Ban, Download, EllipsisVertical, Flag, Send } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Navigate, useLocation, useNavigate, useParams } from "react-router"
import { attempt, client, messageOf, toast, useApp } from "../lib/client.ts"
import { exact, fileSize } from "../lib/format.ts"
import { answerTo, mailPeople, othersIn, replies, type MailThread } from "../lib/mail.ts"
import { download, toObjectUrl } from "../lib/media.ts"
import { htmlText } from "../lib/html-text.ts"
import { linkText } from "../lib/rich-text.tsx"
import { Avatar } from "../ui/avatar.tsx"
import { Badges } from "../ui/badges.tsx"
import { Button, ErrorNote, IconButton, Menu, type MenuItem } from "../ui/kit.tsx"
import { ReportDialog } from "./dialogs.tsx"
import { Confirm } from "./info.tsx"
import { Encryption, useMailFiles } from "./mail-compose.tsx"
import { mailMenu } from "./mail-list.tsx"
import { MailPage } from "./mail-page.tsx"

export function MailRoute({ me }: { me: Me }) {
  const { id } = useParams()
  const thread = useApp((state) => state.mail.find((item) => item.id === id))
  // One that was sent this instant reaches the list a moment later.
  const known = client.mail.all.has(id!)
  if (!thread) return known ? null : <Navigate to="/mail" replace />
  return <Thread key={thread.id} thread={thread} me={me} />
}

function Thread({ thread, me }: { thread: MailThread; me: Me }) {
  const navigate = useNavigate()
  const { mails, subject, last } = thread
  const [dialog, setDialog] = useState<"report" | "block" | null>(null)
  const newest = useRef<HTMLLIElement>(null)
  const others = [
    ...new Set(
      mails.flatMap((mail) => (mail.outside ? [] : othersIn({ ...thread, last: mail }, me.id))),
    ),
  ]
  // Names and pictures as they are now, not as the sender wrote them.
  const people = useQuery({
    queryKey: ["mail-people", ...others.toSorted()],
    queryFn: () => client.mail.people(others),
    enabled: others.length > 0,
    retry: false,
  })
  const sender = mails.findLast((mail) => !mail.mine && !mail.outside)?.from
  const user = people.data?.find((person) => person.id === sender?.id)

  const unread = mails.filter((mail) => !mail.read).map((mail) => mail.id)
  const unreadKey = unread.join()
  useEffect(() => {
    if (unreadKey) void attempt(() => client.mail.mark(unreadKey.split(","), "read"))
  }, [unreadKey])
  useLayoutEffect(() => {
    if (mails.length > 1) void newest.current?.scrollIntoView()
  }, [mails.length])

  const cannot = !me.verified
    ? "Answering is for verified accounts."
    : (last.outside ? answerTo(thread) : othersIn(thread, me.id)).length === 0
      ? "There's nobody here to answer."
      : last.outside && !me.mail?.sends
        ? "This server can't send normal email, so you can't answer."
        : last.outside && me.mail!.addresses.length === 0
          ? "Turn on your address in Settings, Mail to answer."
          : undefined

  const items: MenuItem[] = [
    ...mailMenu(thread, () => void navigate("/mail")),
    ...(user
      ? [
          {
            label: `Report ${user.displayName}`,
            icon: <Flag />,
            onSelect: () => setDialog("report"),
          },
          {
            label: `Block ${user.displayName}`,
            icon: <Ban />,
            danger: true,
            onSelect: () => setDialog("block"),
          },
        ]
      : []),
  ]
  return (
    <section aria-label={`Mail: ${subject}`} className="flex h-full animate-enter flex-col">
      <header className="flex min-h-14 items-center gap-1 border-b px-2 py-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] md:pl-5">
        <IconButton
          label="Back to mail"
          className="md:hidden"
          onClick={() => void navigate("/mail")}
        >
          <ArrowLeft aria-hidden="true" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{subject}</h2>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <Encryption outside={last.outside} />
          </p>
        </div>
        <Menu items={items}>
          <IconButton label="Mail options">
            <EllipsisVertical aria-hidden="true" />
          </IconButton>
        </Menu>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 md:px-5">
        <ol className="max-w-3xl divide-y">
          {mails.map((mail, index) => (
            <li
              key={mail.id}
              ref={index === mails.length - 1 ? newest : undefined}
              className="py-5"
            >
              <Letter mail={mail} me={me} people={people.data} />
            </li>
          ))}
        </ol>
      </div>
      <footer className="border-t pb-[env(safe-area-inset-bottom)]">
        {last.outside && (
          <p className="max-w-3xl px-4 pt-3 pb-1 text-sm text-muted md:px-5">
            The services that carry normal email can read it, and so can this server while it passes
            through. The name on an email can be faked.
          </p>
        )}
        {cannot ? (
          <p className="max-w-3xl px-4 py-3 text-sm text-muted md:px-5">{cannot}</p>
        ) : (
          <Reply thread={thread} me={me} />
        )}
      </footer>
      {dialog === "report" && user && (
        <ReportDialog
          user={user}
          messages={mails.map((mail) => ({
            senderId: mail.from.id ?? "",
            // What the page says, because its sender could have put something else in the text.
            body: `${mail.subject}\n\n${mail.html ? htmlText(mail.html) : mail.text}`.slice(
              0,
              limits.bodyChars,
            ),
            at: mail.at,
          }))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "block" && user && (
        <Confirm
          title={`Block ${user.displayName}?`}
          description="They can't mail you, message you or add you to groups, and they aren't told. You'll both still see groups you share."
          action="Block"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await client.api.block(user.id)
            toast(`${user.displayName} is blocked`)
          }}
        />
      )}
    </section>
  )
}

function Letter({
  mail,
  me,
  people,
}: {
  mail: Mail
  me: Me
  people: Awaited<ReturnType<typeof client.mail.people>> | undefined
}) {
  const { from, to, outside, text, html, files } = mail
  const [asText, setAsText] = useState(false)
  const user = mail.mine ? me : people?.find((person) => person.id === from.id)
  const body = useMemo(() => linkText(text), [text])
  const names = to.map((person) => ({
    ...person,
    name:
      person.id === me.id
        ? "you"
        : (people?.find((known) => known.id === person.id)?.displayName ?? person.name),
  }))
  return (
    <article>
      <header className="flex items-start gap-3">
        <Avatar
          user={user ?? { displayName: from.name || from.address, avatarId: null }}
          size="size-9 text-xs"
        />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="flex items-center gap-1.5 font-medium [overflow-wrap:anywhere]">
              {mail.mine ? "You" : (user?.displayName ?? (from.name || from.address))}
              {!mail.mine && <Badges user={user} />}
            </span>
            {from.address && !mail.mine && (from.name || user) && (
              <span className="text-xs text-muted [overflow-wrap:anywhere]">
                {outside ? from.address : `@${user?.username ?? from.address}`}
              </span>
            )}
          </p>
          <p className="text-xs text-muted">
            to {mailPeople(names)}, <time>{exact.format(mail.at)}</time>
          </p>
        </div>
      </header>
      {html && (
        <Button
          variant="ghost"
          className="mt-2 -ml-4 max-md:min-h-11"
          onClick={() => setAsText(!asText)}
        >
          {asText ? "Show as it was sent" : "Show as text"}
        </Button>
      )}
      {html && !asText ? (
        <div className="mt-2">
          <MailPage
            html={html}
            files={files}
            mine={mail.mine}
            title={`Mail from ${mail.mine ? "you" : from.name || from.address}`}
          />
        </div>
      ) : text ? (
        <div className="mt-4 max-w-[70ch] text-[0.9375rem] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          {body}
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted">Nothing written.</p>
      )}
      {files.length > 0 && (
        <ul aria-label="Files" className="mt-4 flex flex-wrap gap-2">
          {files.map((file) => (
            <li key={file.id} className="max-w-full">
              <Button
                className="max-w-full max-md:min-h-11"
                onClick={() =>
                  void attempt(async () =>
                    download(
                      toObjectUrl(await client.mail.openFile(file.id), file.mime),
                      file.name,
                    ),
                  )
                }
              >
                <Download className="size-4 shrink-0" aria-hidden="true" />
                <span className="sr-only">Save </span>
                <span className="truncate">{file.name}</span>
                <span className="shrink-0 text-xs text-muted">{fileSize(file.size)}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}

function Reply({ thread, me }: { thread: MailThread; me: Me }) {
  const [text, setText] = useState(replies.get(thread.id) ?? "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const { files, clear, button, list } = useMailFiles()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const id = useMemo(() => crypto.randomUUID(), [text, files])
  const { outside, mine, from, to: sentTo } = thread.last
  const others = mine ? sentTo : [from, ...sentTo]
  // The address itself: where an answer really goes can differ from who it says it's from.
  const names = outside
    ? answerTo(thread).join(", ")
    : mailPeople(others.filter((person) => person.id !== me.id))
  const write = (value: string) => {
    setText(value)
    replies.set(thread.id, value)
  }
  async function send() {
    setBusy(true)
    setError(undefined)
    try {
      const { subject } = thread.mails[0]!
      const again = !subject || /^re:/i.test(subject) ? subject : `Re: ${subject}`
      const mail = {
        id,
        subject: again.slice(0, limits.subjectChars),
        text: text.trim(),
        files,
        thread: thread.id,
      }
      if (outside) await client.mail.sendEmail({ ...mail, to: answerTo(thread) })
      else {
        const to = await client.mail.people(othersIn(thread, me.id))
        await client.mail.send({ ...mail, to })
      }
      write("")
      clear()
    } catch (cause) {
      setError(messageOf(cause))
    }
    setBusy(false)
  }
  return (
    <form
      className="flex max-w-3xl flex-col gap-2 p-2 md:px-5"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {list}
      <div className="flex items-end gap-1">
        {button}
        <textarea
          aria-label="Reply"
          placeholder={`Reply to ${names}`}
          value={text}
          rows={text.includes("\n") || text.length > 80 ? 6 : 1}
          maxLength={limits.mailChars}
          onChange={(event) => write(event.target.value)}
          className="min-h-11 min-w-0 flex-1 resize-none rounded-lg border bg-surface px-3 py-2.5 text-base transition-colors placeholder:whitespace-nowrap placeholder:text-muted hover:border-muted/50 focus:border-muted md:text-sm"
        />
        <Button
          type="submit"
          variant="primary"
          className="min-h-11"
          busy={busy}
          disabled={!text.trim() && files.length === 0}
        >
          {!busy && <Send className="size-4" aria-hidden="true" />}
          Reply
        </Button>
      </div>
    </form>
  )
}

/** Asks first, from wherever a mail is being deleted. */
export function DeleteMail() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const ask = (event: Event) => setId((event as CustomEvent<string>).detail)
    window.addEventListener("whispr:delete-mail", ask)
    return () => window.removeEventListener("whispr:delete-mail", ask)
  }, [])
  const thread = useApp((state) => state.mail.find((item) => item.id === id))
  if (!thread) return null
  const open = pathname === `/mail/${thread.id}`
  const several = thread.mails.length > 1
  return (
    <Confirm
      title={several ? `Delete these ${thread.mails.length} mails?` : "Delete this mail?"}
      description="It's removed from all of your devices and can't be brought back. Other people keep their copies."
      action="Delete"
      onClose={() => setId(null)}
      onConfirm={async () => {
        await client.mail.mark(
          thread.mails.map((mail) => mail.id),
          "deleted",
        )
        if (open) void navigate("/mail")
      }}
    />
  )
}
