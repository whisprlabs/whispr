import "../styles.css"
import type { ReportView } from "@whispr/protocol"
import { Api, ApiError } from "@whispr/sdk"
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query"
import { StrictMode, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { exact, fileSize } from "../lib/format.ts"
import { applyPreferences } from "../lib/preferences.ts"
import { Button, Dialog, Empty, ErrorNote, Field, Spinner } from "../ui/kit.tsx"
import { Wordmark } from "../ui/logo.tsx"

const api = new Api({
  url: location.origin,
  fetch: (input, init) => fetch(input, init),
  openSocket: (url) => new WebSocket(url),
})

interface Action {
  title: string
  description: string
  label: string
  run: (password: string, note: string) => Promise<unknown>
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
            await action.run(String(form.get("password")), String(form.get("note")).trim())
            await queries.invalidateQueries()
            onClose()
          } catch (cause) {
            setError((cause as Error).message)
            setBusy(false)
          }
        }}
      >
        <Field label="Reason, kept in the audit log" name="note" required maxLength={500} />
        <Field
          label="Your password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          error={error}
        />
        <Button type="submit" variant="danger" busy={busy} className="w-full">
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

function Reports({ act }: { act: (action: Action) => void }) {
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
            <div className="flex gap-2">
              <Button onClick={() => resolve(report, "dismiss")}>Dismiss</Button>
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

function Users({ act }: { act: (action: Action) => void }) {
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
          <li key={user.id} className="flex items-center justify-between gap-3 py-3 text-sm">
            <span className="min-w-0">
              <span className="block truncate font-medium">@{user.username}</span>
              <span className="text-xs text-muted">
                Joined {user.createdDay}
                {user.role === "admin" && ", admin"}
                {user.suspended && ", suspended"}
              </span>
            </span>
            {user.role !== "admin" && (
              <Button
                variant={user.suspended ? "secondary" : "danger"}
                onClick={() =>
                  act({
                    title: `${user.suspended ? "Restore" : "Suspend"} @${user.username}?`,
                    description: user.suspended
                      ? "They can sign in again."
                      : "They're signed out everywhere and can't sign in.",
                    label: user.suspended ? "Restore account" : "Suspend account",
                    run: (password, reason) =>
                      api.adminSuspend(user.id, { suspended: !user.suspended, reason, password }),
                  })
                }
              >
                {user.suspended ? "Restore" : "Suspend"}
              </Button>
            )}
          </li>
        ))}
      </ul>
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
      <div role="group" aria-label="Section" className="my-6 flex flex-wrap gap-1">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
            className="min-h-11 rounded-lg px-4 text-sm text-muted hover:text-text aria-pressed:bg-surface aria-pressed:text-text md:min-h-9"
          >
            {name}
          </button>
        ))}
      </div>
      {tab === "Overview" && <Overview />}
      {tab === "Reports" && <Reports act={setAction} />}
      {tab === "Accounts" && <Users act={setAction} />}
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
