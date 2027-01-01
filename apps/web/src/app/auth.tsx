import { ApiError } from "@whispr/sdk"
import { Check, Copy, Download } from "lucide-react"
import { useState, type FormEvent } from "react"
import { attempt, client, enterApp, messageOf, toast, useApp } from "../lib/client.ts"
import { useFingerprint } from "../lib/fingerprint.ts"
import { download } from "../lib/media.ts"
import { canUsePasskeys, getPasskey } from "../lib/passkeys.ts"
import { deviceName, isApp, isMail, site } from "../lib/platform.ts"
import { Button, Field } from "../ui/kit.tsx"
import { Mark, Wordmark } from "../ui/logo.tsx"
import { Voice } from "../ui/motion.tsx"
import { PasswordDialog } from "../ui/password-dialog.tsx"
import { CodeField } from "./sign-in-settings.tsx"

type Mode = "login" | "register" | "recover"

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>(
    !isMail && new URLSearchParams(location.search).has("new") ? "register" : "login",
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [needsCode, setNeedsCode] = useState(false)

  const go = (next: Mode) => {
    setMode(next)
    setNeedsCode(false)
    setError(undefined)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>
    const username = (form.username ?? "").trim().toLowerCase()
    setBusy(true)
    setError(undefined)
    try {
      if (mode === "register") {
        const { recoveryCodes } = await client.register(
          { username, displayName: form.displayName!.trim(), password: form.password! },
          deviceName(),
        )
        useApp.setState({ recoveryCodes: recoveryCodes ?? null })
      } else if (mode === "login") {
        await client.login(
          { username, password: form.password!, ...(form.code && { code: form.code }) },
          deviceName(),
        )
      } else {
        await client.recover(
          { username, code: form.code!, newPassword: form.password! },
          deviceName(),
        )
        toast("Password changed. Your other devices were signed out.")
      }
      enterApp()
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "code_needed") setNeedsCode(true)
      else setError(messageOf(cause))
      setBusy(false)
    }
  }
  async function openWithPasskey() {
    setBusy(true)
    setError(undefined)
    try {
      const passkey = await getPasskey(await client.api.passkeyLoginOptions())
      await client.passkeyLogin(passkey, deviceName())
      enterApp()
    } catch (cause) {
      setError(messageOf(cause))
      setBusy(false)
    }
  }

  const copy = {
    login: { title: isMail ? "Sign in to your mail" : "Sign in", action: "Sign in" },
    register: { title: "Create your account", action: "Create account" },
    recover: { title: "Use a recovery code", action: "Reset password" },
  }[mode]

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <main className="mx-auto flex w-full max-w-md flex-col justify-center px-6 py-10">
        <a {...site("/")} className="mb-10 w-fit" aria-label="Whispr home page">
          <Wordmark className="text-2xl" />
        </a>
        <h1 className="mb-1 text-xl font-semibold">{copy.title}</h1>
        <p className="mb-6 text-sm text-muted">
          {mode === "register" && "No email and no phone number. Just pick a name."}
          {mode === "login" &&
            (isMail
              ? "Use your Whispr account. Whispr Mail is for verified accounts."
              : "This device gets its own keys, separate from your others.")}
          {mode === "recover" &&
            "This signs out every other device, removes your passkeys and two-step sign-in, and uses up the code."}
        </p>
        <form key={mode} onSubmit={submit} className="animate-enter space-y-4">
          <Field
            label="Username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            pattern="[A-Za-z0-9_]{3,24}"
            title="3 to 24 letters, numbers or underscores"
            hint={mode === "register" ? "3 to 24 letters, numbers or underscores." : undefined}
          />
          {mode === "register" && (
            <Field
              label="Display name"
              name="displayName"
              autoComplete="nickname"
              required
              maxLength={48}
              hint="What people see. It doesn't have to be your real name."
            />
          )}
          {mode === "recover" && (
            <Field
              label="Recovery code"
              name="code"
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              required
              minLength={8}
            />
          )}
          <Field
            label={mode === "recover" ? "New password" : "Password"}
            name="password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            minLength={mode === "login" ? 1 : 10}
            hint={
              mode === "login" ? undefined : "At least 10 characters. A few random words work well."
            }
          />
          {needsCode && <CodeField autoFocus />}
          {error && (
            <p role="alert" key={error} className="animate-shake text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" busy={busy} className="w-full">
            {copy.action}
          </Button>
          {mode === "login" && !needsCode && canUsePasskeys && (
            <Button disabled={busy} onClick={() => void openWithPasskey()} className="w-full">
              Use a passkey
            </Button>
          )}
        </form>
        <div className="mt-6 flex flex-wrap gap-x-6 text-sm text-muted">
          {/* Accounts are made, and verified, on the main address. */}
          {mode !== "register" && !isMail && (
            <TextButton onClick={() => go("register")}>Create an account</TextButton>
          )}
          {mode !== "login" && <TextButton onClick={() => go("login")}>Sign in instead</TextButton>}
          {mode === "login" && (
            <TextButton onClick={() => go("recover")}>
              {needsCode ? "Lost your authenticator?" : "Forgot your password?"}
            </TextButton>
          )}
        </div>
      </main>
      <aside className="hidden flex-col justify-between overflow-hidden border-l bg-surface p-12 lg:flex">
        <Mark draw className="w-28" />
        <Voice className="mr-3 h-44 w-full text-text" />
        <div className="max-w-md space-y-4">
          <p className="text-3xl font-medium tracking-tight">
            Private by design, not by permission.
          </p>
          <p className="text-muted">
            {isMail
              ? "Mail between people on Whispr is encrypted on this device before it leaves. Email to and from other services isn't, and is always marked."
              : "Messages are encrypted on this device before they leave it. The server passes along something it can't read."}
          </p>
        </div>
      </aside>
    </div>
  )
}

const TextButton = ({ onClick, children }: { onClick: () => void; children: string }) => (
  <button
    type="button"
    onClick={onClick}
    className="min-h-11 underline decoration-muted/50 underline-offset-4 hover:text-text"
  >
    {children}
  </button>
)

export function CodeList({ codes }: { codes: string[] }) {
  return (
    <>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border bg-surface p-4 font-mono text-sm">
        {codes.map((code, index) => (
          <li key={code} className="animate-rise" style={{ "--i": index } as React.CSSProperties}>
            {code}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button
          onClick={() =>
            void attempt(async () => {
              await navigator.clipboard.writeText(codes.join("\n"))
              toast("Copied")
            })
          }
        >
          <Copy className="size-4" aria-hidden="true" /> Copy
        </Button>
        <Button
          onClick={() =>
            void download(
              URL.createObjectURL(new Blob([codes.join("\n")], { type: "text/plain" })),
              "whispr-recovery-codes.txt",
            )
          }
        >
          <Download className="size-4" aria-hidden="true" /> Save as file
        </Button>
      </div>
    </>
  )
}

export function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
      <Wordmark className="text-2xl" />
      <div>
        <h1 className="text-xl font-semibold">Keep these recovery codes</h1>
        <p className="mt-2 text-sm text-muted">
          There is no email reset. If you forget your password, one of these is the only way back
          in. Each works once, and you won't see them again.
        </p>
      </div>
      <CodeList codes={codes} />
      <Button variant="primary" onClick={() => useApp.setState({ recoveryCodes: null })}>
        <Check className="size-4" aria-hidden="true" /> I've saved them
      </Button>
    </main>
  )
}

export function DeviceGate() {
  const [taking, setTaking] = useState(false)
  const print = useFingerprint(client.deviceKey)
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
      <Wordmark className="text-2xl" />
      <div>
        <h1 className="text-xl font-semibold">Approve this device</h1>
        <p className="mt-2 text-sm text-muted">
          {isApp
            ? "In the browser you already use, open Settings, then Data and storage, and choose Move to an app. Your messages come along. Continue there only if the code matches this:"
            : "On a device you already use, open Settings, then Devices. Approve this one only if the code there matches this:"}
        </p>
      </div>
      <output className="rounded-lg border bg-surface p-4 text-center font-mono text-lg">
        {print}
      </output>
      <p className="text-sm text-muted">
        This page moves on by itself once it's approved. New {isMail ? "mail" : "messages"} will
        arrive here. Older ones
        {isApp
          ? " arrive when you move them."
          : isMail
            ? " come along if you open Data and storage there instead, and choose Move to an app."
            : " stay on your other device unless you import a backup."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setTaking(true)}>I lost my other devices</Button>
        <Button variant="ghost" onClick={() => void attempt(() => client.logout())}>
          Sign out
        </Button>
      </div>
      {taking && (
        <PasswordDialog
          title="Remove your other devices?"
          description="Every other device is signed out for good, and this one becomes your only device. People you talk to will see that your keys changed."
          action="Remove and continue"
          danger
          onConfirm={(password) => client.api.takeover(password)}
          onClose={() => setTaking(false)}
        />
      )}
    </main>
  )
}
