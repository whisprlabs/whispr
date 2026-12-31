import type { Device } from "@whispr/protocol"
import { useQuery } from "@tanstack/react-query"
import { Download, X } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { installerUrl, isNewer, useApps } from "../lib/apps.ts"
import { attempt, client, messageOf } from "../lib/client.ts"
import { useFingerprint } from "../lib/fingerprint.ts"
import { fileSize } from "../lib/format.ts"
import { appFor, isApp, site } from "../lib/platform.ts"
import { usePreferences } from "../lib/preferences.ts"
import { Button, buttonStyle, Dialog, ErrorNote, IconButton, Spinner } from "../ui/kit.tsx"

export function Print({ signatureKey }: { signatureKey: string }) {
  const print = useFingerprint(signatureKey)
  return <p className="mt-2 font-mono text-xs">{print}</p>
}

const Step = ({
  number,
  title,
  children,
}: {
  number: number
  title: string
  children: ReactNode
}) => (
  <li className="grid grid-cols-[1.5rem_1fr] gap-x-3">
    <span
      aria-hidden="true"
      className="grid size-6 place-items-center rounded-full bg-raised text-xs font-medium"
    >
      {number}
    </span>
    <div className="min-w-0">
      <h3 className="text-sm leading-6 font-medium">{title}</h3>
      {children}
    </div>
  </li>
)

const here = isApp ? "app" : "browser"
export const MOVE = isApp ? "Move to another device" : "Move to an app"

type State =
  | { at: "choosing"; error?: string }
  | { at: "sending"; name: string; progress: number }
  | { at: "waiting"; name: string }
  | { at: "moved"; name: string; added: number; missing: number }

/** Get the app, sign in there, compare the code, and the history follows. */
export function MoveDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<State>({ at: "choosing" })
  const apps = useApps()
  const installer = appFor && apps.data?.[appFor]
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: () => client.api.devices(),
    // The new device signs in while this is open.
    refetchInterval: state.at === "choosing" ? 3000 : false,
  })
  useEffect(
    () =>
      client.on("history-moved", ({ added, missing }) =>
        setState((now) => ("name" in now ? { at: "moved", name: now.name, added, missing } : now)),
      ),
    [],
  )

  async function move({ id, name, approved }: Device) {
    setState({ at: "sending", name, progress: 0 })
    try {
      if (!approved) await client.api.approveDevice(id)
      await client.sync()
      await client.sendHistory(id, (progress) => setState({ at: "sending", name, progress }))
      // The app may have answered already.
      setState((now) => (now.at === "sending" ? { at: "waiting", name } : now))
    } catch (error) {
      setState({ at: "choosing", error: messageOf(error) })
      void devices.refetch()
    }
  }

  const others = devices.data?.filter((device) => !device.current) ?? []
  return (
    <Dialog
      open
      wide
      title={MOVE}
      description={`Your messages, files and settings go from this ${here} to your other device, encrypted. The server can't read them.`}
      onClose={onClose}
    >
      {state.at === "choosing" && (
        <ol className="space-y-6 pt-2">
          <Step number={1} title="Get the app">
            {installer ? (
              <a href={installerUrl(installer)} download className={buttonStyle("primary", "mt-2")}>
                <Download className="size-4" aria-hidden="true" />
                {appFor === "android" ? "Download for Android" : "Download for Windows"} (
                {fileSize(installer.size)})
              </a>
            ) : (
              <p className="mt-1 text-sm text-muted">
                <a {...site("/downloads")} className="text-text underline underline-offset-4">
                  See which apps there are
                </a>
              </p>
            )}
          </Step>
          <Step number={2} title={`Sign in there as @${client.me!.username}`}>
            <p className="mt-1 text-sm text-muted">It shows a code and then appears here.</p>
          </Step>
          <Step number={3} title="Compare the code and move">
            {devices.error ? (
              <ErrorNote retry={() => void devices.refetch()}>{messageOf(devices.error)}</ErrorNote>
            ) : others.length === 0 ? (
              <p className="mt-1 text-sm text-muted">Waiting for your other device.</p>
            ) : (
              <ul className="mt-1 divide-y">
                {others
                  .toSorted((a, b) => Number(a.approved) - Number(b.approved))
                  .map((device) => (
                    <li
                      key={device.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div>
                        <p className="text-sm">{device.name}</p>
                        <Print signatureKey={device.signatureKey} />
                      </div>
                      <Button
                        variant={device.approved ? "secondary" : "primary"}
                        onClick={() => void move(device)}
                      >
                        {device.approved ? "Move here" : "Codes match, move"}
                      </Button>
                    </li>
                  ))}
              </ul>
            )}
          </Step>
          {state.error && (
            <p role="alert" className="text-sm text-danger">
              {state.error}
            </p>
          )}
        </ol>
      )}
      {(state.at === "sending" || state.at === "waiting") && (
        <div className="space-y-4 pt-2" aria-live="polite">
          <p className="text-sm">
            {state.at === "sending"
              ? `Sending everything to ${state.name}.`
              : `Sent. ${state.name} is saving it. Keep Whispr open there.`}
          </p>
          {state.at === "sending" ? (
            <progress
              aria-label="Sent so far"
              value={state.progress}
              className="h-1.5 w-full accent-brand"
            />
          ) : (
            <Spinner label="Waiting for the app" />
          )}
        </div>
      )}
      {state.at === "moved" && (
        <div className="space-y-4 pt-2">
          <p className="text-sm" role="status">
            Moved {state.added === 1 ? "1 message" : `${state.added} messages`} to{" "}
            <strong className="font-medium">{state.name}</strong>. You can carry on there.
          </p>
          {state.missing > 0 && (
            <p className="text-sm text-danger">
              Some of it didn't arrive. Stay signed in here and move it again.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {state.missing > 0 ? (
              <Button variant="primary" onClick={() => setState({ at: "choosing" })}>
                Move again
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void attempt(() => client.logout())}>
                Sign out of this {here}
              </Button>
            )}
            <Button onClick={onClose}>Keep using both</Button>
          </div>
          <p className="text-xs text-muted">
            Signing out deletes the messages in this {here}. Look at your chats on the other device
            first.
          </p>
        </div>
      )}
    </Dialog>
  )
}

/** In a browser, suggests the app. In the app, says when there is a newer one. */
export function AppNotice() {
  const { suggestApp, set } = usePreferences()
  const [moving, setMoving] = useState(false)
  const apps = useApps()
  const available = appFor && apps.data?.[appFor]
  if (!available) return null
  if (isApp) {
    if (!isNewer(apps.data!.version)) return null
    return (
      <Note title={`Whispr ${apps.data!.version} is out`}>
        <p className="mt-0.5 text-xs text-muted">Install it over this one. Your messages stay.</p>
        <a {...site("/downloads")} className={buttonStyle("secondary", "mt-2")}>
          Get the update
        </a>
      </Note>
    )
  }
  return (
    <>
      {suggestApp && (
        <Note title="Keep your messages for good" onDismiss={() => set({ suggestApp: false })}>
          <p className="mt-0.5 text-xs text-muted">
            A browser can clear its storage. The {appFor === "android" ? "Android" : "Windows"} app
            keeps your messages in its own file, and you can bring these along.
          </p>
          <Button className="mt-2" onClick={() => setMoving(true)}>
            Move to the app
          </Button>
        </Note>
      )}
      {moving && <MoveDialog onClose={() => setMoving(false)} />}
    </>
  )
}

const Note = ({
  title,
  onDismiss,
  children,
}: {
  title: string
  onDismiss?: () => void
  children: ReactNode
}) => (
  <aside
    aria-label={title}
    className="mx-3 mb-3 flex animate-rise rounded-lg border bg-surface p-3"
  >
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium">{title}</p>
      {children}
    </div>
    {onDismiss && (
      <div className="-mt-2 -mr-2">
        <IconButton label="Don't suggest this again" onClick={onDismiss}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
    )}
  </aside>
)
