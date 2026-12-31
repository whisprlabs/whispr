import { Popover } from "radix-ui"
import { useState, type ReactNode } from "react"
import { EMOJI } from "../lib/emoji.ts"

export function EmojiPicker({
  onPick,
  children,
}: {
  onPick: (emoji: string) => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const words = query.trim().toLowerCase()
  const found = EMOJI.filter(([, names]) => names.includes(words))
  return (
    <Popover.Root
      open={open}
      onOpenChange={(value) => {
        setOpen(value)
        setQuery("")
      }}
    >
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          collisionPadding={8}
          sideOffset={6}
          aria-label="Choose an emoji"
          className="z-50 w-80 max-w-[calc(100vw-1rem)] origin-(--radix-popper-transform-origin) animate-pop rounded-xl border bg-surface p-2 shadow-xl shadow-black/40"
        >
          <input
            type="search"
            aria-label="Search emoji"
            placeholder="Search emoji"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mb-2 h-10 w-full rounded-lg bg-raised px-3 text-base placeholder:text-muted md:text-sm"
          />
          <div className="grid max-h-60 grid-cols-7 overflow-y-auto md:grid-cols-8">
            {found.map(([emoji, names]) => (
              <button
                key={emoji}
                type="button"
                aria-label={names}
                className="grid aspect-square min-h-9 press place-items-center rounded-lg text-xl hover:z-10 hover:scale-135"
                onClick={() => {
                  onPick(emoji)
                  setOpen(false)
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
          {found.length === 0 && (
            <p className="p-4 text-center text-sm text-muted">No emoji called that here.</p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
