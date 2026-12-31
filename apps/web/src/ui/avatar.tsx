import type { PublicUser } from "@whispr/protocol"
import { Bookmark, Users } from "lucide-react"
import { useAvatar } from "../lib/media.ts"

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] ?? "")
    .join("")
    .toUpperCase()

export function Avatar({
  user,
  group,
  self,
  online,
  size = "size-10 text-sm",
}: {
  user?: Pick<PublicUser, "displayName" | "avatarId"> | undefined
  group?: boolean
  self?: boolean
  online?: boolean
  size?: string
}) {
  const url = useAvatar(user?.avatarId)
  return (
    <span className={`relative inline-block shrink-0 ${size}`} aria-hidden="true">
      <span className="grid size-full place-items-center overflow-hidden rounded-full bg-raised font-medium text-text">
        {url ? (
          <img src={url} alt="" width={96} height={96} className="size-full object-cover" />
        ) : self ? (
          <Bookmark className="size-[45%]" />
        ) : group ? (
          <Users className="size-[45%]" />
        ) : (
          initials(user?.displayName ?? "?")
        )}
      </span>
      {online && (
        <span className="absolute right-0 bottom-0 size-[28%] rounded-full border-2 border-bg bg-ok" />
      )}
    </span>
  )
}
