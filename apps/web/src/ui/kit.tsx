import { Loader2, X } from "lucide-react"
import { ContextMenu, Dialog as RadixDialog, DropdownMenu, Switch as RadixSwitch } from "radix-ui"
import { useId, type ComponentProps, type ReactNode } from "react"

const variants = {
  primary: "dot-fill bg-brand text-on-brand font-medium",
  secondary: "bg-raised text-text hover:brightness-[1.18]",
  ghost: "text-muted hover:bg-raised hover:text-text",
  danger: "bg-raised text-danger hover:brightness-[1.18]",
}
/** For links that look like a button. */
export const buttonStyle = (variant: keyof typeof variants, className = "") =>
  `inline-flex min-h-10 items-center justify-center gap-2 rounded-lg press px-4 text-sm disabled:opacity-50 ${variants[variant]} ${className}`

export function Button({
  variant = "secondary",
  busy = false,
  className = "",
  children,
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof variants; busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={buttonStyle(variant, className)}
    >
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  )
}

export function IconButton({
  label,
  active = false,
  className = "",
  ...props
}: ComponentProps<"button"> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={`grid size-10 shrink-0 place-items-center rounded-lg press hover:bg-raised hover:text-text disabled:opacity-40 max-md:size-11 [&_svg]:size-5 ${active ? "text-text" : "text-muted"} ${className}`}
    />
  )
}

const inputStyle =
  "w-full rounded-lg border bg-surface px-3 text-base transition-colors hover:border-muted/50 md:text-sm placeholder:text-muted focus:border-muted focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand aria-invalid:border-danger"

export function Field({
  label,
  hint,
  error,
  multiline,
  className = "",
  ...props
}: ComponentProps<"input"> & {
  label: string
  hint?: ReactNode
  error?: string | undefined
  multiline?: boolean
}) {
  const id = useId()
  const described = error || hint ? `${id}-hint` : undefined
  const shared = { id, "aria-describedby": described, "aria-invalid": error ? true : undefined }
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {multiline ? (
        <textarea
          rows={3}
          {...(props as unknown as ComponentProps<"textarea">)}
          {...shared}
          className={`${inputStyle} resize-none py-2`}
        />
      ) : (
        <input {...props} {...shared} className={`${inputStyle} h-11 md:h-10`} />
      )}
      {(error || hint) && (
        <p
          id={described}
          className={`text-xs ${error ? "animate-shake text-danger" : "text-muted"}`}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  )
}

export function Select({
  label,
  hint,
  options,
  ...props
}: ComponentProps<"select"> & {
  label: string
  hint?: string
  options: [string, string, boolean?][]
}) {
  const id = useId()
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div>
        <label htmlFor={id} className="block text-sm leading-snug">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      <select
        id={id}
        {...props}
        className={`${inputStyle} h-11 !w-auto max-w-[55%] shrink-0 md:h-9`}
      >
        {options.map(([value, text, disabled]) => (
          <option key={value} value={value} disabled={disabled}>
            {text}
          </option>
        ))}
      </select>
    </div>
  )
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div>
        <label htmlFor={id} className="block text-sm leading-snug">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      <RadixSwitch.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="group relative h-6 w-10 shrink-0 rounded-full border border-muted/50 bg-raised transition-colors after:absolute after:-inset-2.5 data-[state=checked]:border-brand data-[state=checked]:bg-brand"
      >
        <RadixSwitch.Thumb className="block size-4 origin-left translate-x-0.5 rounded-full bg-text transition-[translate,scale] duration-[420ms] ease-(--spring) group-active:scale-x-125 data-[state=checked]:translate-x-[1.15rem] data-[state=checked]:bg-on-brand" />
      </RadixSwitch.Root>
    </div>
  )
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(value) => !value && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 animate-fade bg-black/60" />
        <RadixDialog.Content
          {...(!description && { "aria-describedby": undefined })}
          className={`fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-xl border bg-bg pb-[env(safe-area-inset-bottom)] shadow-2xl animate-dialog sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-full sm:-translate-1/2 sm:rounded-xl ${wide ? "sm:max-w-lg" : "sm:max-w-md"}`}
        >
          <header className="flex items-start justify-between gap-4 p-4 pb-2">
            <div className="pt-1.5">
              <RadixDialog.Title className="font-semibold">{title}</RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="mt-1 text-sm text-muted">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close asChild>
              <IconButton label="Close">
                <X aria-hidden="true" />
              </IconButton>
            </RadixDialog.Close>
          </header>
          <div className="min-h-0 overflow-y-auto p-4 pt-2">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}

export interface MenuItem {
  label: string
  icon?: ReactNode
  danger?: boolean
  onSelect: () => void
}
const menuStyle =
  "z-50 min-w-48 origin-(--radix-popper-transform-origin) rounded-lg border bg-surface p-1 text-sm shadow-xl shadow-black/40 animate-pop"
const itemStyle =
  "flex min-h-9 items-center gap-2.5 rounded-md px-2.5 outline-none select-none data-highlighted:bg-raised max-md:min-h-11 [&_svg]:size-4"

export function Menu({ items, children }: { items: MenuItem[]; children: ReactNode }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={menuStyle} align="end" sideOffset={4} collisionPadding={8}>
          {items.map(({ label, icon, danger, onSelect }) => (
            <DropdownMenu.Item
              key={label}
              onSelect={onSelect}
              className={`${itemStyle} ${danger ? "text-danger" : ""}`}
            >
              {icon}
              {label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** The same items on right click or long press. */
export function RightClick({ items, children }: { items: MenuItem[]; children: ReactNode }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuStyle} collisionPadding={8}>
          {items.map(({ label, icon, danger, onSelect }) => (
            <ContextMenu.Item
              key={label}
              onSelect={onSelect}
              className={`${itemStyle} ${danger ? "text-danger" : ""}`}
            >
              {icon}
              {label}
            </ContextMenu.Item>
          ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="mx-auto flex max-w-72 animate-enter flex-col items-center gap-2 px-4 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <p className="text-sm text-muted">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

export const Spinner = ({ label = "Loading" }: { label?: string }) => (
  <div role="status" className="grid place-items-center p-8 text-muted">
    <Loader2 className="size-5 animate-spin" aria-hidden="true" />
    <span className="sr-only">{label}</span>
  </div>
)

export const ErrorNote = ({ children, retry }: { children: ReactNode; retry?: () => void }) => (
  <div
    role="alert"
    className="flex items-center justify-between gap-3 rounded-lg bg-surface p-3 text-sm"
  >
    <span className="text-danger">{children}</span>
    {retry && (
      <Button onClick={retry} className="shrink-0">
        Try again
      </Button>
    )}
  </div>
)
