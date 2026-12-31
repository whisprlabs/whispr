import { X } from "lucide-react"
import { dismissToast, useApp } from "../lib/client.ts"

export function Toasts() {
  const toasts = useApp((state) => state.toasts)
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-60 flex flex-col items-center gap-2 px-4"
    >
      {toasts.map(({ id, text, tone }) => (
        <div
          key={id}
          className={`pointer-events-auto flex max-w-md animate-pop items-center gap-2 rounded-lg border bg-surface py-1 pr-1 pl-4 text-sm shadow-xl shadow-black/40 ${tone === "error" ? "text-danger" : ""}`}
        >
          <span className="py-2">{text}</span>
          <button
            type="button"
            aria-label="Dismiss"
            className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-raised"
            onClick={() => dismissToast(id)}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}
