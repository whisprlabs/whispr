import { limits, type Audience, type Me, type PrivacySettings } from "@whispr/protocol"
import { useQuery } from "@tanstack/react-query"
import {
  ArrowLeft,
  Bell,
  Database,
  Info,
  Keyboard,
  Mail,
  MonitorSmartphone,
  Palette,
  Shield,
  UserRound,
  KeyRound,
} from "lucide-react"
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { attempt, client, messageOf, toast } from "../lib/client.ts"
import { exact, fileSize } from "../lib/format.ts"
import { download, squareAvatar } from "../lib/media.ts"
import { chat, messages, you } from "../lib/example.ts"
import { isApp, isMail, site } from "../lib/platform.ts"
import { usePreferences, type Preferences } from "../lib/preferences.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Badges } from "../ui/badges.tsx"
import {
  Button,
  Dialog,
  ErrorNote,
  Field,
  IconButton,
  Select,
  Spinner,
  Toggle,
} from "../ui/kit.tsx"
import { Wordmark } from "../ui/logo.tsx"
import { AccentPicker, StyleSelects, ThemeSelect } from "../ui/look.tsx"
import { Glide } from "../ui/motion.tsx"
import { PasswordDialog } from "../ui/password-dialog.tsx"
import { CodeList } from "./auth.tsx"
import { Confirm } from "./info.tsx"
import { MessageRow } from "./message.tsx"
import { MOVE, MoveDialog, Print } from "./move.tsx"
import { Passkeys, RecoveryEmail, TwoStep } from "./sign-in-settings.tsx"

const SECTIONS = [
  ["profile", "Profile", UserRound, Profile],
  ["account", "Account", KeyRound, Account],
  ["mail", "Mail", Mail, MailAddress],
  ["privacy", "Privacy", Shield, Privacy],
  ["devices", "Devices", MonitorSmartphone, Devices],
  ["notifications", "Notifications", Bell, Notifications],
  ["appearance", "Appearance and accessibility", Palette, Appearance],
  ["data", "Data and storage", Database, Data],
  ["shortcuts", "Keyboard shortcuts", Keyboard, Shortcuts],
  ["about", "About", Info, About],
] as const

export function SettingsScreen({ me }: { me: Me }) {
  const { section } = useParams()
  const navigate = useNavigate()
  const wide = matchMedia("(min-width: 48rem)").matches
  // Nothing to set on a server that doesn't receive email.
  const sections = SECTIONS.filter(([id]) => id !== "mail" || me.mail)
  const active = sections.find(([id]) => id === section) ?? (wide ? sections[0] : undefined)
  const Panel = active?.[3]
  return (
    <div className="flex h-full">
      <nav
        aria-label="Settings"
        className={`w-full shrink-0 overflow-y-auto p-3 md:block md:w-72 md:border-r ${section ? "hidden" : ""}`}
      >
        <h1 className="px-3 py-2 text-lg font-semibold">Settings</h1>
        <Glide highlight="rounded-lg bg-surface">
          <ul>
            {sections.map(([id, label, Icon]) => (
              <li key={id}>
                <Link
                  to={`/settings/${id}`}
                  aria-current={active?.[0] === id ? "page" : undefined}
                  className="flex min-h-11 items-center gap-3 rounded-lg px-3 press text-sm text-muted hover:text-text aria-[current]:text-text md:min-h-10"
                >
                  <Icon className="size-[1.125rem]" aria-hidden="true" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </Glide>
      </nav>
      {active && Panel && (
        <div className={`min-w-0 flex-1 overflow-y-auto ${section ? "" : "hidden md:block"}`}>
          <div key={active[0]} className="max-w-2xl animate-enter px-5 py-5 md:px-10">
            <header className="mb-5 flex items-center gap-1">
              <IconButton
                label="Back to settings"
                className="-ml-3 md:hidden"
                onClick={() => void navigate("/settings")}
              >
                <ArrowLeft aria-hidden="true" />
              </IconButton>
              <h2 className="text-xl font-semibold tracking-tight">{active[1]}</h2>
            </header>
            <Panel me={me} />
          </div>
        </div>
      )}
    </div>
  )
}

const Block = ({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) => (
  <section className="border-t py-5">
    <h3 className="text-sm font-medium">{title}</h3>
    {description && <p className="mt-1 text-sm text-muted">{description}</p>}
    <div className="mt-3">{children}</div>
  </section>
)

function Profile({ me }: { me: Me }) {
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>
    setBusy(true)
    await attempt(async () => {
      await client.updateMe(form)
      toast("Profile saved")
    })
    setBusy(false)
  }
  return (
    <>
      <div className="mb-6 flex items-center gap-4">
        <Avatar user={me} size="size-20 text-2xl" />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            aria-label="Profile picture file"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (!file) return
              void attempt(async () => {
                const avatarId = await client.api.upload(await squareAvatar(file), null)
                await client.updateMe({ avatarId })
              })
            }}
          />
          <Button onClick={() => picker.current?.click()}>Change picture</Button>
          {me.avatarId && (
            <Button
              variant="ghost"
              onClick={() => void attempt(() => client.updateMe({ avatarId: null }))}
            >
              Remove
            </Button>
          )}
          <Badges user={me} />
        </div>
      </div>
      <form onSubmit={save} className="space-y-4">
        <Field
          label="Display name"
          name="displayName"
          defaultValue={me.displayName}
          required
          maxLength={48}
        />
        <Field label="Pronouns" name="pronouns" defaultValue={me.pronouns} maxLength={24} />
        <Field label="Status" name="statusText" defaultValue={me.statusText} maxLength={80} />
        <Field label="About you" name="bio" defaultValue={me.bio} multiline maxLength={280} />
        <p className="text-xs text-muted">
          Profiles aren't end-to-end encrypted, because people need to see them before you've
          talked. Privacy settings decide who that is.
        </p>
        <Button type="submit" variant="primary" busy={busy}>
          Save profile
        </Button>
      </form>
    </>
  )
}

function Account({ me }: { me: Me }) {
  const [dialog, setDialog] = useState<"codes" | "delete" | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [error, setError] = useState<string>()
  const [nameError, setNameError] = useState<string>()
  return (
    <>
      <Block
        title="Username"
        description={`People find you with this. Changing it frees the old one for anyone${me.verified || me.staff ? ", and takes your badges away" : ""}.`}
      >
        <form
          className="flex items-start gap-2"
          onSubmit={async (event) => {
            event.preventDefault()
            const username = String(new FormData(event.currentTarget).get("username"))
            setNameError(undefined)
            try {
              await client.updateMe({ username: username.trim().toLowerCase() })
              toast("Username changed")
            } catch (cause) {
              setNameError(messageOf(cause))
            }
          }}
        >
          <Field
            label="Username"
            name="username"
            defaultValue={me.username}
            pattern="[A-Za-z0-9_]{3,24}"
            title="3 to 24 letters, numbers or underscores"
            required
            autoCapitalize="none"
            className="flex-1"
            error={nameError}
          />
          <Button type="submit" className="mt-[1.6rem]">
            Change
          </Button>
        </form>
      </Block>
      <Block title="Password">
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault()
            const element = event.currentTarget
            const form = new FormData(element)
            setError(undefined)
            try {
              await client.api.changePassword(String(form.get("old")), String(form.get("new")))
              element.reset()
              toast("Password changed")
            } catch (cause) {
              setError(messageOf(cause))
            }
          }}
        >
          <input type="text" autoComplete="username" defaultValue={me.username} hidden readOnly />
          <Field
            label="Current password"
            name="old"
            type="password"
            autoComplete="current-password"
            required
            error={error}
          />
          <Field
            label="New password"
            name="new"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            hint="At least 10 characters."
          />
          <Button type="submit">Change password</Button>
        </form>
      </Block>
      <Block
        title="Two-step sign-in"
        description="Asks for a code from an authenticator app after your password, so a stolen password isn't enough."
      >
        <TwoStep me={me} />
      </Block>
      <Block
        title="Passkeys"
        description="Sign in with your fingerprint, face or device PIN. A passkey takes the place of both your password and the code."
      >
        <Passkeys />
      </Block>
      {typeof me.recoveryEmail === "boolean" && (
        <Block
          title="Recovery email (optional)"
          description="You don't need one. With it, if you forget your password, we mail you a code to choose a new one. We never store the address, only a scrambled version that can't be read."
        >
          <RecoveryEmail on={me.recoveryEmail} />
        </Block>
      )}
      <Block
        title="Recovery codes"
        description={`${me.recoveryCodesLeft} left. Making new ones cancels the old ones.`}
      >
        <Button onClick={() => setDialog("codes")}>Make new codes</Button>
      </Block>
      <Block
        title="Sign out"
        description="Erases messages and keys from this device. Export a backup first if this is your only one."
      >
        <SignOut />
      </Block>
      <Block
        title="Delete account"
        description="Removes your account, profile and anything waiting to be delivered. Messages people already received stay with them."
      >
        <Button variant="danger" onClick={() => setDialog("delete")}>
          Delete account
        </Button>
      </Block>
      {dialog === "codes" && (
        <PasswordDialog
          title="Make new recovery codes"
          description="Your current codes stop working right away."
          action="Make codes"
          onConfirm={async (password) => {
            setCodes((await client.api.newRecoveryCodes(password)).codes)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {codes && (
        <Dialog
          open
          title="Your new recovery codes"
          description="Each works once. You won't see them again."
          onClose={() => setCodes(null)}
        >
          <div className="space-y-4">
            <CodeList codes={codes} />
          </div>
        </Dialog>
      )}
      {dialog === "delete" && (
        <PasswordDialog
          title="Delete your account?"
          description="This can't be undone. Your username becomes available to others."
          action="Delete account"
          danger
          onConfirm={(password) => client.deleteAccount(password)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}

function MailAddress({ me }: { me: Me }) {
  const [busy, setBusy] = useState(false)
  if (!me.mail) return null
  const { domain, addresses, sends, site: mailSite } = me.mail
  const set = async (on: boolean) => {
    setBusy(true)
    await attempt(() => client.setMailAddress(on))
    setBusy(false)
  }
  const on = addresses.length > 0
  if (!me.verified) {
    return (
      <p className="text-sm text-muted">
        Whispr Mail is for verified accounts, and yours doesn't have the badge. The people who run
        this server give it out. {on && "Your address is kept for you and works again once you do."}
      </p>
    )
  }
  return (
    <>
      <p className="text-sm text-muted">
        Mail between Whispr usernames is end-to-end encrypted. With an address of your own you can
        also{" "}
        {sends
          ? "write to normal email addresses, and they can write to you."
          : "receive normal email."}
      </p>
      {mailSite && !isMail && (
        <p className="mt-3 text-sm">
          <a
            href={mailSite}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            Open your inbox on {new URL(mailSite).host}
          </a>
        </p>
      )}
      <div className="mt-3">
        <Toggle
          label={sends ? "Use normal email" : "Receive normal email"}
          hint={on ? "Your address is on." : `You'd get ${me.username}@${domain}.`}
          checked={on}
          disabled={busy}
          onChange={(value) => void set(value)}
        />
      </div>
      {on && (
        <ul aria-label="Your addresses" className="space-y-1 pb-3">
          {addresses.map((name) => (
            <li key={name} className="text-sm [overflow-wrap:anywhere] select-all">
              {name}@{domain}
            </li>
          ))}
        </ul>
      )}
      {on && !addresses.includes(me.username) && (
        <Button busy={busy} onClick={() => void set(true)}>
          Add {me.username}@{domain}
        </Button>
      )}
      <Block title="What to know first">
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted">
          <li>
            Normal email isn't end-to-end encrypted. The services that carry it can read it, and so
            can this server until it has locked it to your devices. After that only you can open it.
          </li>
          {sends ? (
            <>
              <li>
                What you send to a normal address is readable for this server and the services that
                carry it. Your name and address are on it.
              </li>
              <li>You can write to {limits.emailsPerDay} normal addresses a day.</li>
              <li>If an email can't be delivered later on, nobody tells you.</li>
            </>
          ) : (
            <li>You can read normal email here, but not answer it or send any.</li>
          )}
          <li>Anyone who writes to your address can find out that it exists.</li>
          <li>
            An address is yours for good. Nobody else can have it, even if you change your username
            or delete your account.
          </li>
        </ul>
      </Block>
    </>
  )
}

function SignOut() {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <Button onClick={() => setAsking(true)}>Sign out</Button>
      {asking && (
        <Confirm
          title="Sign out and erase this device?"
          description="Messages stored here are gone unless another device or a backup has them."
          action="Sign out"
          onClose={() => setAsking(false)}
          onConfirm={() => client.logout()}
        />
      )}
    </>
  )
}

const WHO: [Audience, string][] = [
  ["everyone", "Everyone"],
  ["contacts", "Contacts"],
  ["nobody", "Nobody"],
]

function Privacy({ me }: { me: Me }) {
  const set = (change: Partial<PrivacySettings>) =>
    void attempt(() => client.updateMe({ privacy: change }))
  const who = (key: "messages" | "groupInvites" | "profile", label: string, hint?: string) => (
    <Select
      label={label}
      {...(hint && { hint })}
      options={WHO}
      value={me.privacy[key]}
      onChange={(event) => set({ [key]: event.target.value as Audience })}
    />
  )
  return (
    <div className="divide-y">
      {who("messages", "Who can message you", "New people always land in Requests first.")}
      {who("groupInvites", "Who can add you to groups")}
      {who("profile", "Who sees your picture, status and bio")}
      <Select
        label="Who sees when you're online"
        hint="Whispr never keeps a last seen time."
        options={WHO.slice(1)}
        value={me.privacy.presence}
        onChange={(event) => set({ presence: event.target.value as "contacts" | "nobody" })}
      />
      <Toggle
        label="Read receipts"
        hint="Off means nobody sees yours, and you don't see theirs."
        checked={me.privacy.readReceipts}
        onChange={(readReceipts) => set({ readReceipts })}
      />
      <Toggle
        label="Typing indicator"
        checked={me.privacy.typing}
        onChange={(typing) => set({ typing })}
      />
      <Toggle
        label="Findable by username"
        hint="Off means only people who already have a conversation with you can reach you."
        checked={me.privacy.discoverable}
        onChange={(discoverable) => set({ discoverable })}
      />
    </div>
  )
}

function Devices() {
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["devices"],
    queryFn: () => client.api.devices(),
  })
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  if (isPending) return <Spinner label="Loading devices" />
  if (error) return <ErrorNote retry={() => void refetch()}>{messageOf(error)}</ErrorNote>
  return (
    <>
      <p className="mb-4 text-sm text-muted">
        Every device has its own keys. To add one, sign in on it and approve it here after comparing
        the code.
      </p>
      <ul className="divide-y">
        {data
          .toSorted((a, b) => Number(a.approved) - Number(b.approved))
          .map((device) => (
            <li key={device.id} className="py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">
                    {device.name}
                    {device.current && (
                      <span className="font-normal text-muted">, this device</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    Added {exact.format(Date.parse(device.createdAt))}. Active {device.lastSeenDay}.
                  </p>
                  <Print signatureKey={device.signatureKey} />
                </div>
                <div className="flex gap-2">
                  {!device.approved && (
                    <Button
                      variant="primary"
                      onClick={() =>
                        void attempt(async () => {
                          await client.api.approveDevice(device.id)
                          await client.sync()
                          await refetch()
                          toast("Device approved")
                        })
                      }
                    >
                      Codes match, approve
                    </Button>
                  )}
                  {!device.current && (
                    <Button variant="danger" onClick={() => setRemoving(device)}>
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
      </ul>
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          description="It's signed out and can't read anything sent from now on. Messages already on it stay there."
          action="Remove device"
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await client.api.revokeDevice(removing.id)
            await client.sync()
            await refetch()
          }}
        />
      )}
    </>
  )
}
function Notifications() {
  const { notifications, notificationPreview, set } = usePreferences()
  const [blocked, setBlocked] = useState(
    typeof Notification === "undefined" || Notification.permission === "denied",
  )
  return (
    <div className="divide-y">
      <Toggle
        label="Notify me about new messages"
        hint={
          blocked
            ? "Your browser is blocking notifications for this site. Allow them there first."
            : isApp
              ? "Only while Whispr is running. Nothing goes through a push service."
              : "Only while Whispr is open in a tab. Nothing goes through a push service."
        }
        disabled={blocked}
        checked={notifications && !blocked}
        onChange={async (on) => {
          if (on && (await Notification.requestPermission()) !== "granted") {
            setBlocked(Notification.permission === "denied")
            return
          }
          set({ notifications: on })
        }}
      />
      <Toggle
        label="Show names and message text"
        hint="Off shows only that something arrived. Your system may keep notification history."
        checked={notificationPreview}
        disabled={!notifications}
        onChange={(value) => set({ notificationPreview: value })}
      />
    </div>
  )
}

/** The same rows as in a real chat, so what you see here is what you get. */
const Preview = () => (
  <div
    inert
    aria-hidden="true"
    className="sticky top-0 z-10 mb-3 overflow-hidden rounded-xl border bg-bg py-3"
  >
    {messages.slice(1, 4).map((message, index) => (
      <MessageRow
        key={message.id}
        conversation={chat}
        message={message}
        meId={you.id}
        first={index !== 0}
        arriving={false}
      />
    ))}
    <p className="px-5 pt-3 text-xl">😀 🥰 😭 🔥 🎉 🐱</p>
  </div>
)

function Appearance() {
  const preferences = usePreferences()
  const { set } = preferences
  return (
    <div className="divide-y">
      <Preview />
      <ThemeSelect />
      <AccentPicker />
      <StyleSelects />
      <Select
        label="Density"
        options={[
          ["comfortable", "Comfortable"],
          ["compact", "Compact"],
        ]}
        value={preferences.density}
        onChange={(event) => set({ density: event.target.value as Preferences["density"] })}
      />
      <Select
        label="Text size"
        options={[
          ["0.9", "Small"],
          ["1", "Normal"],
          ["1.15", "Large"],
          ["1.3", "Larger"],
        ]}
        value={String(preferences.fontScale)}
        onChange={(event) => set({ fontScale: Number(event.target.value) })}
      />
      <Toggle
        label="Reduce motion"
        hint="Already on if your system asks for it."
        checked={preferences.reducedMotion}
        onChange={(reducedMotion) => set({ reducedMotion })}
      />
      <Toggle
        label="Enter sends the message"
        hint="Off makes Enter a new line and Ctrl or Cmd with Enter send."
        checked={preferences.enterSends}
        onChange={(enterSends) => set({ enterSends })}
      />
    </div>
  )
}

function Data() {
  const [used, setUsed] = useState<number>()
  const [persisted, setPersisted] = useState<boolean>()
  const [backupKey, setBackupKey] = useState<string | null>(null)
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [error, setError] = useState<string>()
  const [moving, setMoving] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (isApp) {
      void import("@tauri-apps/api/core")
        .then(({ invoke }) => invoke<number>("store_size"))
        .then(setUsed)
      return
    }
    void navigator.storage.estimate().then(({ usage }) => setUsed(usage))
    void navigator.storage.persisted().then(setPersisted)
  }, [])
  return (
    <>
      <Block
        title="On this device"
        description={
          isApp
            ? "Messages and files live in one encrypted file that belongs to Whispr. They stay until you delete them or sign out."
            : "Messages and files live here, encrypted. The server deletes its copies after delivery, or after 30 days at most."
        }
      >
        <p className="text-sm">{used === undefined ? "Measuring" : `${fileSize(used)} used`}</p>
        {persisted === false && (
          <div className="mt-3">
            <p className="mb-2 text-sm text-muted">
              Your browser may clear this when the disk fills up.
            </p>
            <Button
              onClick={async () => {
                const kept = await navigator.storage.persist()
                setPersisted(kept)
                toast(kept ? "Your browser will keep it" : "Your browser said no. Keep a backup.")
              }}
            >
              Ask the browser to keep it
            </Button>
          </div>
        )}
      </Block>
      <Block
        title={MOVE}
        description="Sends the messages, files and settings on this device to another one of yours, encrypted all the way."
      >
        <Button onClick={() => setMoving(true)}>{MOVE}</Button>
        {moving && <MoveDialog onClose={() => setMoving(false)} />}
      </Block>
      <Block
        title="Export a backup"
        description="Saves message text and settings to an encrypted file. Attachments aren't included. The key is shown once and isn't stored anywhere."
      >
        <Button
          onClick={() =>
            void attempt(async () => {
              const backup = await client.exportBackup()
              void download(
                URL.createObjectURL(new Blob([backup.file], { type: "application/json" })),
                `whispr-backup-${new Date().toISOString().slice(0, 10)}.json`,
              )
              setBackupKey(backup.key)
            })
          }
        >
          Export backup
        </Button>
      </Block>
      <Block
        title="Import a backup"
        description="Adds messages this device doesn't have. Nothing here is overwritten."
      >
        <input
          ref={picker}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label="Backup file"
          onChange={(event) => {
            const input = event.target
            const picked = input.files?.[0]
            setError(undefined)
            if (!picked) return
            void attempt(async () => {
              setFile({ name: picked.name, text: await picked.text() })
              input.value = ""
            })
          }}
        />
        <Button onClick={() => picker.current?.click()}>Choose backup file</Button>
      </Block>
      {backupKey && (
        <Dialog
          open
          title="Save your backup key"
          description="The file is useless without it, and nobody can recover it for you. Keep them in different places."
          onClose={() => setBackupKey(null)}
        >
          <output className="block rounded-lg border bg-surface p-4 font-mono text-sm break-all">
            {backupKey}
          </output>
          <Button
            className="mt-3 w-full"
            onClick={() =>
              void attempt(async () => {
                await navigator.clipboard.writeText(backupKey)
                toast("Key copied")
              })
            }
          >
            Copy key
          </Button>
        </Dialog>
      )}
      {file && (
        <Dialog open title="Import backup" description={file.name} onClose={() => setFile(null)}>
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault()
              const key = String(new FormData(event.currentTarget).get("key")).trim()
              try {
                const added = await client.importBackup(file.text, key)
                setFile(null)
                toast(added === 1 ? "Added 1 message" : `Added ${added} messages`)
              } catch {
                setError("That key doesn't open this file, or the file is damaged.")
              }
            }}
          >
            <Field
              label="Backup key"
              name="key"
              required
              autoFocus
              autoComplete="off"
              spellCheck={false}
              error={error}
            />
            <Button type="submit" variant="primary" className="w-full">
              Import
            </Button>
          </form>
        </Dialog>
      )}
    </>
  )
}

const MAIL_KEYS: [string, string][] = [
  ["Ctrl or Cmd + K", "Search mail"],
  ["Alt + N", "New mail"],
]
const KEYS: [string, string][] = [
  ["Ctrl or Cmd + K", "Search people and messages"],
  ["Ctrl or Cmd + Shift + F", "Search the open conversation"],
  ["Alt + N", "New message"],
  ["Alt + Up or Down", "Previous or next conversation"],
  ["Up, in an empty box", "Edit your last message"],
  ["Ctrl or Cmd + B, I", "Bold, italic"],
  ["Shift + Enter", "New line"],
  ["Esc", "Cancel a reply or an edit"],
]
function Shortcuts() {
  return (
    <>
      <dl className="divide-y text-sm">
        {(isMail ? MAIL_KEYS : KEYS).map(([keys, what]) => (
          <div key={keys} className="flex justify-between gap-6 py-3">
            <dt>{what}</dt>
            <dd className="text-right text-muted">
              <kbd className="font-sans">{keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
      {!isMail && (
        <>
          <h3 className="mt-6 mb-2 text-sm font-medium">Formatting</h3>
          <p className="text-sm text-muted">
            **bold**, *italic*, ~~crossed out~~, `code`, and three backticks for a code block.
          </p>
        </>
      )}
    </>
  )
}

function About() {
  return (
    <div className="space-y-4 text-sm">
      <Wordmark className="text-2xl" />
      <p>Version {__APP_VERSION__}. Free software under the AGPL 3.0 licence.</p>
      <p className="text-muted">
        Messages use Messaging Layer Security (RFC 9420). No independent review of Whispr or its
        encryption library has happened yet, so don't rely on it where a mistake could put someone
        in danger.
      </p>
      <ul className="space-y-1">
        {[
          ["/security", "How the encryption works"],
          ["/privacy", "What the server can see"],
          ["/guidelines", "Community guidelines"],
        ].map(([href, label]) => (
          <li key={href}>
            <a
              {...site(href!)}
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}
