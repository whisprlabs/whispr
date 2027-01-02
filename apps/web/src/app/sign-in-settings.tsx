import type { Me } from "@whispr/protocol"
import { useQuery } from "@tanstack/react-query"
import { Copy } from "lucide-react"
import { useState } from "react"
import { attempt, client, messageOf, toast } from "../lib/client.ts"
import { exact } from "../lib/format.ts"
import { likelyMeant } from "../lib/mail.ts"
import { canUsePasskeys, createPasskey } from "../lib/passkeys.ts"
import { deviceName } from "../lib/platform.ts"
import { Button, Dialog, ErrorNote, Field, Spinner } from "../ui/kit.tsx"
import { Mistyped } from "../ui/mistyped.tsx"
import { PasswordDialog } from "../ui/password-dialog.tsx"
import { Qr } from "../ui/qr.tsx"
import { Confirm } from "./info.tsx"

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
const newSecret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => BASE32[byte % 32]).join("")

export function TwoStep({ me }: { me: Me }) {
  const [dialog, setDialog] = useState<"on" | "off" | null>(null)
  if (me.twoStep) {
    return (
      <>
        <p className="mb-3 text-sm">It's on. Signing in with your password also takes a code.</p>
        <Button onClick={() => setDialog("off")}>Turn off</Button>
        {dialog === "off" && (
          <PasswordDialog
            title="Turn off two-step sign-in?"
            description="Your password alone will be enough to sign in."
            action="Turn off"
            danger
            onConfirm={async (password) => {
              await client.turnOffTwoStep(password)
              toast("Two-step sign-in is off")
            }}
            onClose={() => setDialog(null)}
          />
        )}
      </>
    )
  }
  const stranded = me.recoveryCodesLeft === 0
  return (
    <>
      {stranded && (
        <p className="mb-3 text-sm">
          Make new recovery codes first. Without one, losing your phone would lock you out.
        </p>
      )}
      <Button disabled={stranded} onClick={() => setDialog("on")}>
        Set up
      </Button>
      {dialog === "on" && <SetUp username={me.username} onClose={() => setDialog(null)} />}
    </>
  )
}

function SetUp({ username, onClose }: { username: string; onClose: () => void }) {
  const [secret] = useState(newSecret)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <Dialog
      open
      onClose={onClose}
      title="Set up two-step sign-in"
      description="Scan this with an authenticator app, or type in the key. Then enter the code it shows."
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          setBusy(true)
          setError(undefined)
          try {
            await client.turnOnTwoStep({
              password: String(form.get("password")),
              secret,
              code: String(form.get("code")),
            })
            toast("Two-step sign-in is on")
            onClose()
          } catch (cause) {
            setError(messageOf(cause))
            setBusy(false)
          }
        }}
      >
        <Qr
          text={`otpauth://totp/Whispr:${username}?secret=${secret}&issuer=Whispr`}
          label="QR code for your authenticator app"
          width="w-44"
        />
        <div className="flex items-center gap-2">
          <code aria-label="Key" className="min-w-0 flex-1 font-mono text-sm break-words">
            {secret.replace(/(.{4})(?=.)/g, "$1 ")}
          </code>
          <Button
            onClick={() =>
              void attempt(async () => {
                await navigator.clipboard.writeText(secret)
                toast("Copied")
              })
            }
          >
            <Copy className="size-4" aria-hidden="true" /> Copy key
          </Button>
        </div>
        <Field
          label="Your password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <CodeField />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <p className="text-sm text-muted">
          If you lose your authenticator, a recovery code gets you back in.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Turn on
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export const CodeField = ({ autoFocus = false }: { autoFocus?: boolean }) => (
  <Field
    label="Code from your authenticator app"
    name="code"
    inputMode="numeric"
    autoComplete="one-time-code"
    pattern="\s*(\d\s*){6}"
    title="Six digits"
    required
    autoFocus={autoFocus}
  />
)

export const EmailCodeField = () => (
  <Field
    label="Code from the email"
    name="emailCode"
    inputMode="numeric"
    autoComplete="one-time-code"
    pattern="\s*(\d\s*){8}"
    title="Eight digits"
    hint="It can take a minute. Look in your spam folder too."
    required
    autoFocus
  />
)

export function RecoveryEmail({ on }: { on: boolean }) {
  const [dialog, setDialog] = useState<"add" | "remove" | null>(null)
  return (
    <>
      {on && (
        <p className="mb-3 text-sm">
          It's on. We can't show you which address it is, because we don't have it.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setDialog("add")}>{on ? "Change email" : "Add email"}</Button>
        {on && <Button onClick={() => setDialog("remove")}>Remove email</Button>}
      </div>
      {dialog === "add" && <AddEmail onClose={() => setDialog(null)} />}
      {dialog === "remove" && (
        <PasswordDialog
          title="Remove your recovery email?"
          description="After that, only a recovery code gets you back in if you forget your password."
          action="Remove email"
          danger
          onConfirm={async (password) => {
            await client.removeRecoveryEmail(password)
            toast("Recovery email removed")
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}

function AddEmail({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("")
  const [kept, setKept] = useState<string>()
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const meant = likelyMeant(email.trim())
  return (
    <Dialog
      open
      onClose={onClose}
      title={sent ? "Check your email" : "Add a recovery email"}
      description={
        sent
          ? `We sent a code to ${email.trim()}. Enter it here within 15 minutes.`
          : "Anyone who can read this inbox can choose a new password for you, so pick one that is well protected. They can't read your old messages."
      }
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          if (!sent && meant && kept !== email) return setAsking(true)
          setBusy(true)
          setError(undefined)
          try {
            if (sent) {
              await client.confirmRecoveryEmail(String(form.get("emailCode")))
              toast("Recovery email added")
              return onClose()
            }
            await client.api.addRecoveryEmail(String(form.get("password")), email.trim())
            setSent(true)
          } catch (cause) {
            setError(messageOf(cause))
          }
          setBusy(false)
        }}
      >
        {sent ? (
          <EmailCodeField />
        ) : (
          <>
            <div>
              <Field
                label="Email"
                type="email"
                autoComplete="email"
                required
                autoFocus
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setAsking(false)
                }}
              />
              {asking && meant && (
                <Mistyped
                  meant={meant}
                  onUse={() => {
                    setEmail(meant)
                    setAsking(false)
                  }}
                  onKeep={() => {
                    setKept(email)
                    setAsking(false)
                  }}
                />
              )}
            </div>
            <Field
              label="Your password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          {sent && (
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                setSent(false)
                setError(undefined)
              }}
            >
              Back
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {sent ? "Confirm email" : "Send code"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function Passkeys() {
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["passkeys"],
    queryFn: () => client.api.passkeys(),
  })
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  if (isPending) return <Spinner label="Loading passkeys" />
  if (error) return <ErrorNote retry={() => void refetch()}>{messageOf(error)}</ErrorNote>
  return (
    <>
      {data.length > 0 && (
        <ul aria-label="Your passkeys" className="mb-3 divide-y">
          {data.map((passkey) => (
            <li key={passkey.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{passkey.name}</p>
                <p className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]">
                  Works on {passkey.site}. Added {exact.format(Date.parse(passkey.createdAt))}.
                </p>
              </div>
              <Button
                variant="danger"
                aria-label={`Remove passkey ${passkey.name}`}
                onClick={() => setRemoving(passkey)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {canUsePasskeys ? (
        <Button onClick={() => setAdding(true)}>Add a passkey</Button>
      ) : (
        <p className="text-sm text-muted">
          You can't add or use one here. Open Whispr in an up-to-date browser for that.
        </p>
      )}
      {adding && (
        <PasswordDialog
          title="Add a passkey"
          description="After your password, your browser asks where to keep it."
          action="Continue"
          onConfirm={async (password) => {
            const passkey = await createPasskey(await client.api.passkeyOptions(password))
            await client.api.addPasskey({ name: deviceName(), passkey })
            await refetch()
            toast("Passkey added")
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {removing && (
        <Confirm
          title="Remove this passkey?"
          description="It stops working right away. Your browser or password manager may still list it, and you can delete it there."
          action="Remove passkey"
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await client.api.removePasskey(removing.id)
            await refetch()
          }}
        />
      )}
    </>
  )
}
