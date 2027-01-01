import type { PublicUser } from "@whispr/protocol"
import type { Conversation, LocalMessage } from "@whispr/sdk"
import { useQuery } from "@tanstack/react-query"
import { Check, Search } from "lucide-react"
import { startTransition, useEffect, useState, type ReactNode } from "react"
import { useNavigate } from "react-router"
import { attempt, client, messageOf, toast, useApp } from "../lib/client.ts"
import { peerOf, titleOf } from "../lib/format.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Name } from "../ui/badges.tsx"
import { Button, Dialog, Empty, ErrorNote, Field, Spinner } from "../ui/kit.tsx"
import { isRequest } from "./shell.tsx"

export const useContacts = () =>
  useQuery({
    queryKey: ["contacts"],
    queryFn: async () => {
      const contacts = await client.api.contacts()
      // Replaced, not merged: someone who is no longer a contact must not stay online.
      useApp.setState({ online: Object.fromEntries(contacts.map((c) => [c.user.id, c.online])) })
      return contacts
    },
  })

export function NewChat({
  initial,
  onClose,
  onGroup,
}: {
  initial: string
  onClose: () => void
  onGroup: () => void
}) {
  const navigate = useNavigate()
  const contacts = useContacts()
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function start(find: () => Promise<PublicUser>) {
    setBusy(true)
    setError(undefined)
    try {
      const user = await find()
      const id = await client.open({ kind: "dm", userId: user.id })
      // Together, so that the conversation behind the dialog never catches what is typed next.
      startTransition(() => {
        onClose()
        void navigate(`/c/${id}`)
      })
    } catch (cause) {
      setError(messageOf(cause))
      setBusy(false)
    }
  }

  const needle = name.trim().replace(/^@/, "").toLowerCase()
  const listed = contacts.data?.filter(({ user }) =>
    `${user.username} ${user.displayName}`.toLowerCase().includes(needle),
  )
  return (
    <Dialog open onClose={onClose} title="New message">
      <form
        className="mb-4 space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          void start(() => client.api.lookup(needle))
        }}
      >
        <Field
          label="Username"
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          required
          error={error}
          hint="The exact name. Whispr has no directory to browse."
        />
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={onGroup}>
            New group instead
          </Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!needle}>
            Start conversation
          </Button>
        </div>
      </form>
      {listed && listed.length > 0 && (
        <>
          <h3 className="mb-1 text-xs font-medium text-muted">Your contacts</h3>
          <ul>
            {listed.map(({ user }) => (
              <li key={user.id}>
                <PersonButton
                  user={user}
                  disabled={busy}
                  onClick={() => void start(async () => user)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  )
}

function PersonButton({
  user,
  trailing,
  ...props
}: {
  user: PublicUser
  trailing?: ReactNode
  disabled?: boolean
  "aria-pressed"?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      {...props}
      className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-surface"
    >
      <Avatar user={user} size="size-9 text-xs" />
      <span className="min-w-0 flex-1">
        <Name user={user} className="text-sm" />
        <span className="block truncate text-xs text-muted">@{user.username}</span>
      </span>
      {trailing}
    </button>
  )
}

export function PeoplePicker({
  exclude = [],
  chosen,
  onChange,
}: {
  exclude?: string[]
  chosen: string[]
  onChange: (ids: string[]) => void
}) {
  const { data, error, isPending, refetch } = useContacts()
  if (isPending) return <Spinner label="Loading contacts" />
  if (error) return <ErrorNote retry={() => void refetch()}>{messageOf(error)}</ErrorNote>
  const people = data.filter(({ user }) => !exclude.includes(user.id))
  if (people.length === 0) {
    return (
      <Empty title="Nobody to add yet">
        People become contacts once one of you accepts the other's first message.
      </Empty>
    )
  }
  return (
    <ul aria-label="Contacts" className="max-h-72 overflow-y-auto px-2">
      {people.map(({ user }) => {
        const on = chosen.includes(user.id)
        return (
          <li key={user.id}>
            <PersonButton
              user={user}
              aria-pressed={on}
              onClick={() =>
                onChange(on ? chosen.filter((id) => id !== user.id) : [...chosen, user.id])
              }
              trailing={
                <span
                  className={`grid size-5 place-items-center rounded border ${on ? "border-brand bg-brand text-on-brand" : "border-muted"}`}
                >
                  {on && <Check className="size-4" aria-hidden="true" />}
                </span>
              }
            />
          </li>
        )
      })}
    </ul>
  )
}

export function NewGroup({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <Dialog
      open
      onClose={onClose}
      title="New group"
      description="The name, description and messages are encrypted. The server only knows who is in it."
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          setBusy(true)
          setError(undefined)
          try {
            const id = await client.open(
              { kind: "group", userIds: chosen },
              {
                name: String(form.get("name")).trim(),
                description: String(form.get("description")).trim(),
              },
            )
            // Together, so that the conversation behind the dialog never catches what is typed next.
            startTransition(() => {
              onClose()
              void navigate(`/c/${id}`)
            })
          } catch (cause) {
            setError(messageOf(cause))
            setBusy(false)
          }
        }}
      >
        <Field label="Group name" name="name" required maxLength={80} autoFocus />
        <Field label="Description (optional)" name="description" maxLength={500} />
        <PeoplePicker chosen={chosen} onChange={setChosen} />
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={chosen.length === 0}
          className="w-full"
        >
          {chosen.length === 0
            ? "Choose at least one person"
            : `Create group with ${chosen.length} ${chosen.length === 1 ? "person" : "people"}`}
        </Button>
      </form>
    </Dialog>
  )
}

export function AddMembers({
  conversation,
  onClose,
}: {
  conversation: Conversation
  onClose: () => void
}) {
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <Dialog
      open
      onClose={onClose}
      title="Add people"
      description="They can read messages from now on, but nothing sent before they joined."
    >
      <div className="space-y-4">
        <PeoplePicker
          exclude={conversation.detail.members.map((m) => m.user.id)}
          chosen={chosen}
          onChange={setChosen}
        />
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button
          variant="primary"
          busy={busy}
          disabled={chosen.length === 0}
          className="w-full"
          onClick={async () => {
            setBusy(true)
            try {
              await client.change(conversation.id, () =>
                client.api.addMembers(conversation.id, chosen),
              )
              onClose()
            } catch (cause) {
              setError(messageOf(cause))
              setBusy(false)
            }
          }}
        >
          Add to group
        </Button>
      </div>
    </Dialog>
  )
}

export function ForwardDialog({
  message,
  onClose,
}: {
  message: LocalMessage
  onClose: () => void
}) {
  const { conversations, me } = useApp()
  const [query, setQuery] = useState("")
  const needle = query.trim().toLowerCase()
  const options = conversations.filter(
    (c) => !c.left && !isRequest(c, me!.id) && titleOf(c, me!.id).toLowerCase().includes(needle),
  )
  return (
    <Dialog open onClose={onClose} title="Forward to">
      <div className="relative mb-2">
        <Search
          className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
        <input
          type="search"
          autoFocus
          aria-label="Find a conversation"
          placeholder="Find a conversation"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-11 w-full rounded-lg bg-surface pr-3 pl-9 text-base placeholder:text-muted md:text-sm"
        />
      </div>
      <ul>
        {options.map((conversation) => (
          <li key={conversation.id}>
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-surface"
              onClick={() => {
                onClose()
                void attempt(async () => {
                  await client.forward(message, conversation.id)
                  toast(`Forwarded to ${titleOf(conversation, me!.id)}`)
                })
              }}
            >
              <Avatar
                user={peerOf(conversation, me!.id)}
                group={conversation.detail.kind === "group"}
                self={conversation.detail.kind === "self"}
                size="size-9 text-xs"
              />
              <span className="truncate">{titleOf(conversation, me!.id)}</span>
            </button>
          </li>
        ))}
      </ul>
      {options.length === 0 && <Empty title="No conversation by that name" />}
    </Dialog>
  )
}

export function VerifyDialog({
  conversation,
  onClose,
}: {
  conversation: Conversation
  onClose: () => void
}) {
  const me = useApp((state) => state.me)!
  const peer = peerOf(conversation, me.id)
  const [groups, setGroups] = useState<string[]>()
  const verified = peer ? client.isVerified(peer.id) : false
  useEffect(() => {
    void attempt(() => client.safetyNumber(conversation.id)).then(setGroups)
  }, [conversation])
  return (
    <Dialog
      open
      onClose={onClose}
      title="Safety number"
      description={
        peer
          ? `Compare this with ${peer.displayName} in person or on a call you trust. If the numbers match, nobody is sitting between you.`
          : "Everyone in this group sees the same number. If yours differs, somebody has different keys."
      }
    >
      {groups ? (
        <output className="grid grid-cols-4 gap-x-2 gap-y-2 rounded-lg border bg-surface p-4 text-center font-mono text-base tabular-nums">
          {groups.map((group, index) => (
            <span key={index}>{group}</span>
          ))}
        </output>
      ) : (
        <Spinner />
      )}
      {peer && (
        <Button
          variant={verified ? "secondary" : "primary"}
          className="mt-4 w-full"
          onClick={() =>
            void attempt(async () => {
              await client.setVerified(peer.id, !verified)
              onClose()
            })
          }
        >
          {verified ? "Clear verification" : "They match, mark as verified"}
        </Button>
      )}
      <p className="mt-3 text-xs text-muted">
        The number changes when someone adds or replaces a device. Whispr tells you when that
        happens.
      </p>
    </Dialog>
  )
}

const REASONS = [
  ["spam", "Spam"],
  ["harassment", "Harassment or threats"],
  ["illegal", "Illegal content"],
  ["impersonation", "Pretending to be someone else"],
  ["other", "Something else"],
] as const

export function ReportDialog({
  user,
  messages,
  onClose,
}: {
  user: PublicUser
  messages: Pick<LocalMessage, "senderId" | "body" | "at">[]
  onClose: () => void
}) {
  const [attach, setAttach] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const theirs = messages.filter((m) => m.senderId === user.id && m.body).slice(-10)
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Report ${user.displayName}`}
      description="Whoever runs this server reviews reports. They can't read your messages unless you include them."
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          setBusy(true)
          try {
            await client.api.report({
              userId: user.id,
              reason: form.get("reason") as (typeof REASONS)[number][0],
              details: String(form.get("details")).trim(),
              messages: attach
                ? theirs.map((m) => ({ body: m.body, at: new Date(m.at).toISOString() }))
                : [],
            })
            toast("Report sent")
            onClose()
          } catch (cause) {
            setError(messageOf(cause))
            setBusy(false)
          }
        }}
      >
        <fieldset>
          <legend className="mb-1 text-sm font-medium">What's wrong?</legend>
          {REASONS.map(([value, label]) => (
            <label key={value} className="flex min-h-10 items-center gap-3 text-sm max-md:min-h-11">
              <input
                type="radio"
                name="reason"
                value={value}
                required
                className="size-4 accent-brand"
              />
              {label}
            </label>
          ))}
        </fieldset>
        <Field label="Anything to add? (optional)" name="details" multiline maxLength={1000} />
        {theirs.length > 0 && (
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={attach}
              onChange={(event) => setAttach(event.target.checked)}
              className="mt-0.5 size-4 accent-brand"
            />
            <span>
              Include their last {theirs.length === 1 ? "message" : `${theirs.length} messages`}
              <span className="block text-xs text-muted">
                These are decrypted here and sent readable. Reviewers can't prove who wrote them.
              </span>
            </span>
          </label>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button type="submit" variant="primary" busy={busy} className="w-full">
          Send report
        </Button>
      </form>
    </Dialog>
  )
}
