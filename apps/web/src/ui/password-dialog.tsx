import { useState } from "react"
import { messageOf } from "../lib/client.ts"
import { Button, Dialog, Field } from "./kit.tsx"

/** For actions that a borrowed, unlocked device should not be enough for. */
export function PasswordDialog({
  title,
  description,
  action,
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string
  description: string
  action: string
  danger?: boolean
  onConfirm: (password: string) => Promise<unknown>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <Dialog open onClose={onClose} title={title} description={description}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const password = String(new FormData(event.currentTarget).get("password"))
          setBusy(true)
          setError(undefined)
          try {
            await onConfirm(password)
            onClose()
          } catch (cause) {
            setError(messageOf(cause))
            setBusy(false)
          }
        }}
      >
        <Field
          label="Your password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          error={error}
        />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} busy={busy}>
            {action}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
