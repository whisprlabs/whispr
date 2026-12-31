import type { Me, Member } from "@whispr/protocol"
import type { Conversation, LocalMessage } from "@whispr/sdk"
import {
  Ban,
  FileText,
  Flag,
  Link2,
  LogOut,
  MoreHorizontal,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useNavigate } from "react-router"
import { attempt, client, toast, useApp } from "../lib/client.ts"
import { fileSize, peerOf, relative, TIMERS, titleOf } from "../lib/format.ts"
import { mediaKind } from "../lib/media-kind.ts"
import { saveFile, useAttachment } from "../lib/media.ts"
import { linksIn } from "../lib/rich-text.tsx"
import { Avatar } from "../ui/avatar.tsx"
import { Badges, Name } from "../ui/badges.tsx"
import { Button, Dialog, Field, IconButton, Menu, Select, Toggle } from "../ui/kit.tsx"
import { AddMembers, ReportDialog } from "./dialogs.tsx"

const Section = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="border-t px-5 py-4">
    {title && <h3 className="mb-2 text-sm font-medium">{title}</h3>}
    {children}
  </section>
)

export function InfoPanel({
  conversation,
  messages,
  me,
  onVerify,
  onJump,
  onClose,
}: {
  conversation: Conversation
  messages: LocalMessage[]
  me: Me
  onVerify: () => void
  onJump: (id: string) => void
  onClose: () => void
}) {
  const { id, detail, settings } = conversation
  const navigate = useNavigate()
  const [dialog, setDialog] = useState<"add" | "edit" | "report" | "block" | "leave" | null>(null)
  const peer = peerOf(conversation, me.id)
  const role = detail.members.find((m) => m.user.id === me.id)?.role
  const isAdmin = role === "owner" || role === "admin"
  const group = detail.kind === "group"
  const verified = peer ? client.isVerified(peer.id) : false
  const close = () => setDialog(null)

  return (
    <aside
      aria-label="Conversation details"
      onKeyDown={(event) => event.key === "Escape" && !event.defaultPrevented && onClose()}
      className="fixed inset-0 z-30 flex w-full animate-from-right flex-col overflow-y-auto bg-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:static lg:z-auto lg:w-80 lg:shrink-0 lg:border-l"
    >
      <header className="flex min-h-14 items-center justify-between pr-2 pl-5">
        <h2 className="text-sm font-semibold">Details</h2>
        <IconButton label="Close details" onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </header>

      <div className="flex flex-col items-center gap-1 px-5 pb-5 text-center">
        <Avatar user={peer} group={group} self={detail.kind === "self"} size="size-20 text-2xl" />
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 font-semibold">
          <span className="min-w-0 break-words">{titleOf(conversation, me.id)}</span>
          <Badges user={peer} />
        </div>
        {peer && (
          <p className="text-sm text-muted">
            @{peer.username}
            {peer.pronouns && `, ${peer.pronouns}`}
          </p>
        )}
        {peer?.statusText && <p className="text-sm">{peer.statusText}</p>}
        {(peer?.bio || settings.description) && (
          <p className="mt-1 text-sm break-words whitespace-pre-wrap text-muted">
            {peer?.bio || settings.description}
          </p>
        )}
        {group && isAdmin && !conversation.left && (
          <Button variant="ghost" onClick={() => setDialog("edit")}>
            Edit name and description
          </Button>
        )}
      </div>

      <Section title="Encryption">
        <p className="text-sm text-muted">
          {verified
            ? `You checked ${peer?.displayName}'s safety number.`
            : `Messages, files and reactions here are end-to-end encrypted${group ? ", and so is the group's name" : ""}.`}
        </p>
        {!conversation.left && (
          <Button onClick={onVerify} className="mt-3 w-full">
            <ShieldCheck className="size-4" aria-hidden="true" /> View safety number
          </Button>
        )}
      </Section>

      {!conversation.left && (
        <Section>
          <Toggle
            label="Mute"
            hint="No notifications, and no count in the tab."
            checked={settings.muted}
            onChange={(muted) => void attempt(() => client.setLocal(id, { muted }))}
          />
          {(!group || isAdmin) && (
            <Select
              label="Disappearing messages"
              hint="Doesn't stop screenshots or copies."
              options={TIMERS.map(([value, label]) => [String(value), label])}
              value={String(settings.expiresIn)}
              onChange={(event) =>
                void attempt(() =>
                  client.setGroupInfo(id, {
                    name: settings.name,
                    description: settings.description,
                    expiresIn: event.target.value === "null" ? null : Number(event.target.value),
                  }),
                )
              }
            />
          )}
          {group && isAdmin && (
            <Toggle
              label="Only admins can write"
              checked={detail.announceOnly}
              onChange={(value) =>
                void attempt(() => client.change(id, () => client.api.setAnnounceOnly(id, value)))
              }
            />
          )}
        </Section>
      )}

      {group && (
        <Section title={`${detail.members.length} members`}>
          {isAdmin && !conversation.left && (
            <Button className="mb-2 w-full" onClick={() => setDialog("add")}>
              <UserPlus className="size-4" aria-hidden="true" /> Add people
            </Button>
          )}
          <ul>
            {detail.members.map((member) => (
              <MemberRow
                key={member.user.id}
                member={member}
                conversationId={id}
                me={me}
                myRole={conversation.left ? undefined : role}
              />
            ))}
          </ul>
        </Section>
      )}

      <Shared conversationId={id} version={messages} onJump={onJump} />

      {detail.kind !== "self" && (
        <Section>
          <div className="flex flex-col items-stretch gap-1">
            {peer && (
              <>
                <Button variant="danger" onClick={() => setDialog("block")}>
                  <Ban className="size-4" aria-hidden="true" /> Block
                </Button>
                <Button variant="danger" onClick={() => setDialog("report")}>
                  <Flag className="size-4" aria-hidden="true" /> Report
                </Button>
              </>
            )}
            {!conversation.left && (
              <Button variant="danger" onClick={() => setDialog("leave")}>
                <LogOut className="size-4" aria-hidden="true" />{" "}
                {group ? "Leave group" : "End conversation"}
              </Button>
            )}
            {conversation.left && (
              <Button
                variant="danger"
                onClick={() => {
                  void navigate("/")
                  void attempt(() => client.forget(id))
                }}
              >
                <Trash2 className="size-4" aria-hidden="true" /> Delete from this device
              </Button>
            )}
          </div>
        </Section>
      )}

      {dialog === "add" && <AddMembers conversation={conversation} onClose={close} />}
      {dialog === "report" && peer && (
        <ReportDialog user={peer} messages={messages} onClose={close} />
      )}
      {dialog === "edit" && (
        <Dialog open title="Group details" onClose={close}>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              void attempt(() =>
                client.setGroupInfo(id, {
                  name: String(form.get("name")).trim(),
                  description: String(form.get("description")).trim(),
                  expiresIn: settings.expiresIn,
                }),
              )
              close()
            }}
          >
            <Field
              label="Group name"
              name="name"
              defaultValue={settings.name}
              required
              maxLength={80}
            />
            <Field
              label="Description"
              name="description"
              defaultValue={settings.description}
              multiline
              maxLength={500}
            />
            <Button type="submit" variant="primary" className="w-full">
              Save changes
            </Button>
          </form>
        </Dialog>
      )}
      {dialog === "block" && peer && (
        <Confirm
          title={`Block ${peer.displayName}?`}
          description="They can't message you or add you to groups, and they aren't told. You'll both still see groups you share."
          action="Block"
          onClose={close}
          onConfirm={async () => {
            await client.api.block(peer.id)
            toast(`${peer.displayName} is blocked`)
          }}
        />
      )}
      {dialog === "leave" && (
        <Confirm
          title={group ? "Leave this group?" : "End this conversation?"}
          description={
            group
              ? "You stop receiving messages. What you already have stays on this device until you delete it."
              : "It closes for both of you. Messages already on each device stay there until deleted."
          }
          action={group ? "Leave group" : "End conversation"}
          onClose={close}
          onConfirm={async () => {
            await client.api.removeMember(id, me.id)
            await client.sync()
          }}
        />
      )}
    </aside>
  )
}

export function Confirm({
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  title: string
  description: string
  action: string
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open title={title} description={description} onClose={onClose}>
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="danger"
          busy={busy}
          onClick={async () => {
            setBusy(true)
            await attempt(onConfirm)
            onClose()
          }}
        >
          {action}
        </Button>
      </div>
    </Dialog>
  )
}

const ROLE = { owner: "Owner", admin: "Admin", member: "" }

function MemberRow({
  member: { user, role },
  conversationId,
  me,
  myRole,
}: {
  member: Member
  conversationId: string
  me: Me
  myRole: Member["role"] | undefined
}) {
  const navigate = useNavigate()
  const online = useApp((state) => state.online[user.id])
  const mine = user.id === me.id
  const canRemove = !mine && (myRole === "owner" || (myRole === "admin" && role === "member"))
  const change = (action: () => Promise<unknown>) =>
    void attempt(() => client.change(conversationId, action))
  const items = [
    ...(mine
      ? []
      : [
          {
            label: "Message",
            onSelect: () =>
              void attempt(async () => {
                void navigate(`/c/${await client.open({ kind: "dm", userId: user.id })}`)
              }),
          },
        ]),
    ...(myRole === "owner" && !mine
      ? [
          {
            label: role === "admin" ? "Make a regular member" : "Make an admin",
            onSelect: () =>
              change(() =>
                client.api.setRole(conversationId, user.id, role === "admin" ? "member" : "admin"),
              ),
          },
        ]
      : []),
    ...(canRemove
      ? [
          {
            label: "Remove from group",
            danger: true,
            onSelect: () => change(() => client.api.removeMember(conversationId, user.id)),
          },
        ]
      : []),
  ]
  return (
    <li className="flex items-center gap-3 py-1.5">
      <Avatar user={user} online={online ?? false} size="size-8 text-xs" />
      <span className="min-w-0 flex-1">
        <Name user={mine ? { ...user, displayName: "You" } : user} className="text-sm" />
        <span className="block truncate text-xs text-muted">@{user.username}</span>
      </span>
      {ROLE[role] && <span className="text-xs text-muted">{ROLE[role]}</span>}
      {items.length > 0 && (
        <Menu items={items}>
          <IconButton label={`Options for ${user.displayName}`}>
            <MoreHorizontal aria-hidden="true" />
          </IconButton>
        </Menu>
      )}
    </li>
  )
}

const KINDS = ["Media", "Files", "Links"] as const

/** shortcut: reads the whole conversation to find attachments, index them when histories get huge. */
function Shared({
  conversationId,
  version,
  onJump,
}: {
  conversationId: string
  version: unknown
  onJump: (id: string) => void
}) {
  const [kind, setKind] = useState<(typeof KINDS)[number]>("Media")
  const [all, setAll] = useState<LocalMessage[]>([])
  useEffect(() => {
    void client.messages(conversationId, Infinity, Infinity).then(setAll)
  }, [conversationId, version])

  const isMedia = (m: LocalMessage) =>
    m.file !== undefined && ["image", "video"].includes(mediaKind(m.file.mime))
  const media = all.filter(isMedia)
  const files = all.filter((m) => m.file && !isMedia(m) && !m.file.voice)
  const links = all.flatMap((message) => linksIn(message.body).map((url) => ({ message, url })))
  const count = { Media: media.length, Files: files.length, Links: links.length }[kind]
  return (
    <Section title="Shared here">
      <div role="group" aria-label="Kind" className="mb-3 flex gap-1">
        {KINDS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={kind === name}
            onClick={() => setKind(name)}
            className="min-h-11 rounded-md px-3 text-[0.8125rem] text-muted hover:text-text aria-pressed:bg-surface aria-pressed:text-text md:min-h-8"
          >
            {name}
          </button>
        ))}
      </div>
      {count === 0 && <p className="text-sm text-muted">No {kind.toLowerCase()} yet.</p>}
      {kind === "Media" && (
        <ul className="grid grid-cols-3 gap-1">
          {media.slice(0, 60).map((message) => (
            <li key={message.id}>
              <Thumb message={message} onOpen={() => onJump(message.id)} />
            </li>
          ))}
        </ul>
      )}
      {kind === "Files" && (
        <ul>
          {files.map((message) => (
            <li key={message.id}>
              <button
                type="button"
                onClick={() => void attempt(() => saveFile(message.file!))}
                className="flex w-full items-center gap-3 rounded-lg py-2 text-left text-sm hover:bg-surface"
              >
                <FileText className="size-5 shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{message.file!.name}</span>
                  <span className="text-xs text-muted">
                    {fileSize(message.file!.size)}, {relative(message.at)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {kind === "Links" && (
        <ul>
          {links.map(({ message, url }, index) => (
            <li key={`${message.id}-${index}`}>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="flex min-h-11 items-center gap-3 rounded-lg text-sm hover:bg-surface"
              >
                <Link2 className="size-5 shrink-0 text-muted" aria-hidden="true" />
                <span className="truncate">{url.replace(/^https?:\/\//, "")}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function Thumb({ message, onOpen }: { message: LocalMessage; onOpen: () => void }) {
  const file = message.file!
  const { url } = useAttachment(file, mediaKind(file.mime) === "image")
  return (
    <button
      type="button"
      aria-label={`Go to ${file.name}`}
      onClick={onOpen}
      className="block aspect-square w-full overflow-hidden rounded-md bg-surface p-0 text-xs text-muted"
    >
      {url ? (
        <img src={url} alt="" width={96} height={96} className="size-full object-cover" />
      ) : (
        <span className="block truncate px-1">{file.name}</span>
      )}
    </button>
  )
}
