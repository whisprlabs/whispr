import type { PublicUser } from "@whispr/protocol"
import { BadgeCheck } from "lucide-react"

type Badged = Partial<Pick<PublicUser, "verified" | "staff">>

/** Drawn from the server's flags only. Names can't contain these, so nobody can type one. */
export function Badges({ user }: { user: Badged | undefined }) {
  if (!user?.verified && !user?.staff) return null
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {user.verified && (
        <span role="img" aria-label="Verified account" title="Verified account">
          <BadgeCheck className="size-4 fill-brand text-[#09090b]" aria-hidden="true" />
        </span>
      )}
      {user.staff && (
        <span
          title="Works for this server"
          className="rounded-sm border border-current px-1 text-[0.6875rem] leading-4 font-medium text-brand-text"
        >
          Staff
        </span>
      )}
    </span>
  )
}

export function Name({
  user,
  className = "",
}: {
  user: Badged & { displayName: string }
  className?: string
}) {
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${className}`}>
      <span className="truncate">{user.displayName}</span>
      <Badges user={user} />
    </span>
  )
}
