import "../styles.css"
import { OFFICIAL_USERNAME, limits, type AccountView, type ReportView } from "@whispr/protocol"
import { ArrowLeft } from "lucide-react"
import { Api, ApiError } from "@whispr/sdk"
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query"
import { StrictMode, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { exact, fileSize } from "../lib/format.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Badges, Name } from "../ui/badges.tsx"
import { applyPreferences } from "../lib/preferences.ts"
import { Button, Dialog, Empty, ErrorNote, Field, Spinner } from "../ui/kit.tsx"
import { Wordmark } from "../ui/logo.tsx"
import { Glide } from "../ui/motion.tsx"

const api = new Api({
  url: location.origin,
  fetch: (input, init) => fetch(input, init),
  openSocket: (url) => new WebSocket(url),
})

interface Action {
  title: string
  description: string
  label: string
  /** Asks for text to send, and isn't styled as a warning. */
  writes?: boolean
  harmless?: boolean
  run: (password: string, note: string, text: string) => Promise<unknown>
}

/** Every action asks for the password again and leaves a reason in the audit log. */
function ActionDialog({ action, onClose }: { action: Action; onClose: () => void }) {
  const queries = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <Dialog open title={action.title} description={action.description} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          setBusy(true)
          setError(undefined)
          try {
            await action.run(
              String(form.get("password")),
              String(form.get("note")).trim(),
              String(form.get("text") ?? "").trim(),
            )
            await queries.invalidateQueries()
            onClose()
          } catch (cause) {
            setError((cause as Error).message)
            setBusy(false)
          }
        }}
      >
        {action.writes && (
          <Field label="Message" name="text" multiline required maxLength={limits.officialChars} />
        )}
        <Field label="Reason, kept in the audit log" name="note" required maxLength={500} />
        <Field
          label="Your password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          error={error}
        />
        <Button
          type="submit"
          variant={action.harmless ? "primary" : "danger"}
          busy={busy}
          className="w-full"
        >
          {action.label}
        </Button>
      </form>
    </Dialog>
  )
}

function useAdmin<T>(key: string, load: () => Promise<T>) {
  const { data, error, refetch } = useQuery({ queryKey: [key], queryFn: load, retry: false })
  const fallback = error ? (
    <ErrorNote retry={() => void refetch()}>{error.message}</ErrorNote>
  ) : data === undefined ? (
    <Spinner />
  ) : null
  return { data, fallback }
}

function Overview() {
  const { data, fallback } = useAdmin("overview", api.adminOverview)
  if (!data) return fallback
  const hours = Math.floor(data.uptimeSeconds / 3600)
  const facts: [string, string | number][] = [
    ["Accounts", data.users],
    ["Suspended", data.suspended],
    ["Open reports", data.openReports],
    ["Connected devices", data.connections],
    ["Messages waiting for delivery", data.pendingMessages],
    ["Encrypted files stored", fileSize(data.storedBytes)],
    ["Running for", hours > 0 ? `${hours} h` : `${Math.floor(data.uptimeSeconds / 60)} min`],
  ]
  return (
    <dl className="divide-y border-y text-sm">
      {facts.map(([label, value]) => (
        <div key={label} className="flex justify-between py-3">
          <dt className="text-muted">{label}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Reports({
  act,
  onAccount,
}: {
  act: (action: Action) => void
  onAccount: (id: string) => void
}) {
  const { data, fallback } = useAdmin("reports", api.adminReports)
  if (!data) return fallback
  if (data.length === 0) return <Empty title="No reports" />
  const resolve = (report: ReportView, action: "dismiss" | "suspend") =>
    act({
      title:
        action === "suspend" ? `Suspend @${report.reported?.username}?` : "Dismiss this report?",
      description:
        action === "suspend"
          ? "They're signed out everywhere and can't come back until you restore them."
          : "Nothing happens to the account.",
      label: action === "suspend" ? "Suspend account" : "Dismiss report",
      run: (password, note) => api.adminResolve(report.id, { action, note, password }),
    })
  return (
    <ul className="divide-y border-y">
      {data.map((report) => (
        <li key={report.id} className="space-y-3 py-5 text-sm">
          <p>
            <strong className="font-medium">
              @{report.reported?.username ?? "deleted account"}
            </strong>{" "}
            reported by @{report.reporter?.username ?? "deleted account"} for {report.reason}
            <span className="block text-xs text-muted">
              {exact.format(Date.parse(report.createdAt))}
            </span>
          </p>
          {report.details && <p className="whitespace-pre-wrap">{report.details}</p>}
          {report.messages.length > 0 && (
            <div>
              <p className="mb-1 text-xs text-muted">
                Included by the reporter. Whispr can't prove who wrote these.
              </p>
              <ul className="space-y-1 rounded-lg bg-surface p-3">
                {report.messages.map((message, index) => (
                  <li key={index} className="break-words">
                    {message.body}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {report.resolvedAt ? (
            <p className="text-muted">
              Resolved {exact.format(Date.parse(report.resolvedAt))}: {report.resolution}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => resolve(report, "dismiss")}>Dismiss</Button>
              {report.reported && (
                <Button onClick={() => onAccount(report.reported!.id)}>Open account</Button>
              )}
              {report.reported && (
                <Button variant="danger" onClick={() => resolve(report, "suspend")}>
                  Suspend account
                </Button>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

function Users({ onOpen }: { onOpen: (id: string) => void }) {
  const [query, setQuery] = useState("")
  const { data, fallback } = useAdmin(`users:${query}`, () => api.adminUsers(query))
  return (
    <>
      <Field
        label="Username starts with"
        value={query}
        onChange={(event) => setQuery(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
        maxLength={24}
      />
      <div className="mt-4">{fallback}</div>
      {data?.length === 0 && <Empty title="Nobody by that name" />}
      <ul className="divide-y">
        {data?.map((user) => (
          <li key={user.id}>
            <button
              type="button"
              onClick={() => onOpen(user.id)}
              className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-3 text-left text-sm hover:bg-surface"
            >
              <Avatar user={user} />
              <span className="min-w-0 flex-1">
                <Name user={user} className="font-medium" />
                <span className="block truncate text-muted">@{user.username}</span>
              </span>
              <span className="shrink-0 text-xs text-muted">
                {user.suspended ? "Suspended" : user.role === "admin" && "Admin"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

/** What each button does to an account. Admins can only be given badges and messages here. */
function actionsFor(
  view: AccountView,
): { title: string; actions: (Action & { off?: boolean })[] }[] {
  const { user, suspended } = view
  const at = `@${user.username}`
  const moderate = (body: object) => (password: string, reason: string) =>
    api.adminModerate(user.id, { ...body, reason, password })
  const badge = (name: "verified" | "staff", label: string): Action => ({
    title: `${user[name] ? "Remove" : "Give"} the ${label} badge?`,
    description: `Everyone sees badges next to the name of ${at}. ${name === "verified" ? "This one also gives them Whispr Mail." : "This one gives no extra rights."}`,
    label: `${user[name] ? "Remove" : "Give"} ${label} badge`,
    harmless: !user[name],
    run: moderate({
      action: "badges",
      verified: user.verified,
      staff: user.staff,
      [name]: !user[name],
    }),
  })
  const groups = [
    {
      title: "Contact",
      actions: [
        {
          title: `Message ${at}`,
          description: `Sent as @${OFFICIAL_USERNAME}. They can't reply. It isn't end-to-end encrypted, and they're told so.`,
          label: "Send message",
          writes: true,
          harmless: true,
          run: (password: string, reason: string, body: string) =>
            api.adminModerate(user.id, { action: "message", body, reason, password }),
        },
      ],
    },
    { title: "Badges", actions: [badge("verified", "verified"), badge("staff", "staff")] },
  ]
  if (view.role === "admin") return groups
  return [
    ...groups,
    {
      title: "Profile",
      actions: [
        {
          title: `Reset the name of ${at}?`,
          description: `Their display name becomes ${user.username}. They can change it again.`,
          label: "Reset name",
          off: user.displayName === user.username,
          run: moderate({ action: "reset", field: "displayName" }),
        },
        {
          title: `Remove the picture of ${at}?`,
          description: "They can upload another one.",
          label: "Remove picture",
          off: !user.avatarId,
          run: moderate({ action: "reset", field: "avatar" }),
        },
        {
          title: `Clear the description of ${at}?`,
          description: "This empties their bio, status and pronouns.",
          label: "Clear description",
          off: !user.bio && !user.statusText && !user.pronouns,
          run: moderate({ action: "reset", field: "description" }),
        },
      ],
    },
    {
      title: "Access",
      actions: [
        {
          title: `${suspended ? "Restore" : "Suspend"} ${at}?`,
          description: suspended
            ? "They can sign in again."
            : "They're signed out everywhere and can't sign in.",
          label: suspended ? "Restore account" : "Suspend account",
          harmless: suspended,
          run: (password: string, reason: string) =>
            api.adminSuspend(user.id, { suspended: !suspended, reason, password }),
        },
      ],
    },
  ]
}

function Account({
  id,
  act,
  onBack,
}: {
  id: string
  act: (action: Action) => void
  onBack: () => void
}) {
  const { data, fallback } = useAdmin(`account:${id}`, () => api.adminUser(id))
  const back = (
    <Button variant="ghost" className="-ml-4" onClick={onBack}>
      <ArrowLeft className="size-4" aria-hidden="true" /> All accounts
    </Button>
  )
  if (!data)
    return (
      <>
        {back}
        {fallback}
      </>
    )
  const { user } = data
  const facts: [string, string | number][] = [
    ["Joined", data.createdDay],
    ["Devices", data.devices],
    ["Files stored", fileSize(data.storedBytes)],
    ["Reports about them", data.reports],
    ["Official messages sent", data.officialMessages],
  ]
  return (
    <>
      {back}
      <header className="mt-4 flex items-center gap-4">
        <Avatar user={user} size="size-20 text-2xl" />
        <div className="min-w-0 text-sm">
          <h2 className="flex min-w-0 items-center gap-1.5 text-lg font-semibold">
            <span className="truncate">{user.displayName}</span>
            <Badges user={user} />
          </h2>
          <p className="text-muted">
            @{user.username}
            {user.pronouns && `, ${user.pronouns}`}
          </p>
          {data.suspended ? (
            <p className="text-danger">Suspended</p>
          ) : (
            data.role === "admin" && <p>Admin</p>
          )}
        </div>
      </header>
      {(user.statusText || user.bio) && (
        <div className="mt-4 space-y-2 text-sm">
          {user.statusText && <p className="break-words">{user.statusText}</p>}
          {user.bio && <p className="break-words whitespace-pre-wrap text-muted">{user.bio}</p>}
        </div>
      )}
      <dl className="mt-6 divide-y border-y text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="flex justify-between py-3">
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {actionsFor(data).map(({ title, actions }) => (
        <section key={title} className="flex flex-wrap items-center gap-2 border-b py-4">
          <h3 className="w-full text-sm font-medium sm:w-28">{title}</h3>
          {actions.map(({ off, ...action }) => (
            <Button
              key={action.label}
              variant={action.label === "Suspend account" ? "danger" : "secondary"}
              disabled={off}
              onClick={() => act(action)}
            >
              {action.label}
            </Button>
          ))}
        </section>
      ))}
      <p className="mt-4 text-xs text-muted">
        Messages and the people they talk to aren't shown here. The server can't read their chats.
        {data.role === "admin" && " Admins can't be reset or suspended from this page."}
      </p>
    </>
  )
}

function Audit() {
  const { data, fallback } = useAdmin("audit", api.adminAudit)
  if (!data) return fallback
  if (data.length === 0) return <Empty title="No admin actions yet" />
  return (
    <ul className="divide-y border-y text-sm">
      {data.map((entry) => (
        <li key={entry.id} className="py-3">
          <span className="font-medium">{entry.action}</span> on {entry.target} by {entry.admin}
          <span className="block text-muted">{entry.note}</span>
          <span className="text-xs text-muted">{exact.format(Date.parse(entry.at))}</span>
        </li>
      ))}
    </ul>
  )
}

const Frame = ({ children }: { children: ReactNode }) => (
  <main className="mx-auto max-w-3xl px-5 py-6">{children}</main>
)

const TABS = ["Overview", "Reports", "Accounts", "Audit log"] as const

function Admin() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview")
  const [action, setAction] = useState<Action | null>(null)
  const [account, setAccount] = useState<string | null>(null)
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, retry: false })
  if (me.isPending)
    return (
      <Frame>
        <Spinner />
      </Frame>
    )
  if (me.error || me.data.role !== "admin") {
    const signedOut = me.error instanceof ApiError && me.error.status === 401
    return (
      <Frame>
        <Empty
          title={
            me.data
              ? "This account isn't an administrator"
              : signedOut
                ? "Sign in first"
                : "Can't load this page"
          }
          action={
            <a href="/app/" className="underline underline-offset-4">
              Open Whispr
            </a>
          }
        >
          {me.data
            ? "Whoever runs the server can promote one from its command line."
            : signedOut
              ? "The admin page uses the same sign in as the app."
              : me.error?.message}
        </Empty>
      </Frame>
    )
  }
  return (
    <main className="mx-auto max-w-3xl px-5 py-6">
      <header className="flex items-center justify-between">
        <h1 className="flex items-baseline gap-2">
          <Wordmark /> <span className="text-sm text-muted">admin</span>
        </h1>
        <span className="text-sm text-muted">@{me.data.username}</span>
      </header>
      <Glide
        role="group"
        aria-label="Section"
        highlight="rounded-lg bg-surface"
        className="my-6 flex flex-wrap gap-1"
      >
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            onClick={() => {
              setTab(name)
              setAccount(null)
            }}
            className="press min-h-11 rounded-lg px-4 text-sm text-muted hover:text-text aria-pressed:text-text md:min-h-9"
          >
            {name}
          </button>
        ))}
      </Glide>
      {tab === "Overview" && <Overview />}
      {tab === "Reports" && (
        <Reports
          act={setAction}
          onAccount={(id) => {
            setAccount(id)
            setTab("Accounts")
          }}
        />
      )}
      {tab === "Accounts" &&
        (account ? (
          <Account key={account} id={account} act={setAction} onBack={() => setAccount(null)} />
        ) : (
          <Users onOpen={setAccount} />
        ))}
      {tab === "Audit log" && <Audit />}
      {action && <ActionDialog action={action} onClose={() => setAction(null)} />}
    </main>
  )
}

applyPreferences()
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <Admin />
    </QueryClientProvider>
  </StrictMode>,
)
