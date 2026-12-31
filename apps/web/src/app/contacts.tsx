import type { PublicUser } from "@whispr/protocol"
import { useQuery } from "@tanstack/react-query"
import { Copy, MoreHorizontal, QrCode, UserPlus } from "lucide-react"
import qrcode from "qrcode-generator"
import { useState } from "react"
import { useNavigate } from "react-router"
import { attempt, client, messageOf, toast, useApp } from "../lib/client.ts"
import { SERVER } from "../lib/platform.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Badges, Name } from "../ui/badges.tsx"
import { Button, Dialog, Empty, ErrorNote, IconButton, Menu, Spinner } from "../ui/kit.tsx"
import { Confirm } from "./info.tsx"
import { useContacts } from "./dialogs.tsx"

export function Contacts({ onAdd }: { onAdd: () => void }) {
  const navigate = useNavigate()
  const { data, error, isPending, refetch } = useContacts()
  const blocks = useQuery({ queryKey: ["blocks"], queryFn: () => client.api.blocks() })
  const online = useApp((state) => state.online)
  const me = useApp((state) => state.me)!
  const [sharing, setSharing] = useState(false)
  const [removing, setRemoving] = useState<PublicUser | null>(null)
  const message = (user: PublicUser) =>
    void attempt(async () => {
      void navigate(`/c/${await client.open({ kind: "dm", userId: user.id })}`)
    })
  return (
    <div className="mx-auto h-full max-w-2xl overflow-y-auto px-4 py-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">Contacts</h1>
        <div className="flex gap-2">
          <Button onClick={() => setSharing(true)}>
            <QrCode className="size-4" aria-hidden="true" /> Share your name
          </Button>
          <Button variant="primary" onClick={onAdd}>
            <UserPlus className="size-4" aria-hidden="true" /> Add someone
          </Button>
        </div>
      </header>
      {isPending && <Spinner label="Loading contacts" />}
      {error && <ErrorNote retry={() => void refetch()}>{messageOf(error)}</ErrorNote>}
      {data?.length === 0 && (
        <Empty title="No contacts yet">
          Send someone a message. When they accept, they show up here.
        </Empty>
      )}
      <ul>
        {data?.map(({ user }, index) => (
          <li
            key={user.id}
            className="flex animate-rise items-center gap-1"
            style={{ "--i": index } as React.CSSProperties}
          >
            <button
              type="button"
              onClick={() => message(user)}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-[background-color,translate] duration-300 ease-(--settle) hover:translate-x-1 hover:bg-surface"
            >
              <Avatar user={user} online={online[user.id] ?? false} />
              <span className="min-w-0">
                <Name user={user} className="text-sm font-medium" />
                <span className="block truncate text-sm text-muted">
                  {user.statusText || `@${user.username}`}
                </span>
              </span>
            </button>
            <Menu
              items={[
                { label: "Message", onSelect: () => message(user) },
                { label: "Remove contact", danger: true, onSelect: () => setRemoving(user) },
              ]}
            >
              <IconButton label={`Options for ${user.displayName}`}>
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </Menu>
          </li>
        ))}
      </ul>
      {blocks.data && blocks.data.length > 0 && (
        <>
          <h2 className="mt-8 mb-2 text-sm font-medium">Blocked</h2>
          <ul>
            {blocks.data.map((user) => (
              <li key={user.id} className="flex items-center gap-3 px-2 py-2 text-sm">
                <Avatar user={user} size="size-8 text-xs" />
                <span className="min-w-0 flex-1 truncate">
                  {user.displayName} <span className="text-muted">@{user.username}</span>
                </span>
                <Badges user={user} />
                <Button
                  onClick={() =>
                    void attempt(async () => {
                      await client.api.unblock(user.id)
                      await blocks.refetch()
                    })
                  }
                >
                  Unblock
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {sharing && <ShareName username={me.username} onClose={() => setSharing(false)} />}
      {removing && (
        <Confirm
          title={`Remove ${removing.displayName}?`}
          description="Your conversation stays. They lose anything you share with contacts only."
          action="Remove contact"
          onClose={() => setRemoving(null)}
          onConfirm={() => client.api.removeContact(removing.id)}
        />
      )}
    </div>
  )
}

function ShareName({ username, onClose }: { username: string; onClose: () => void }) {
  const link = `${SERVER}/app/#add=${username}`
  const code = qrcode(0, "M")
  code.addData(link)
  code.make()
  const size = code.getModuleCount()
  let path = ""
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`@${username}`}
      description="Scanning this opens a new message to you. It holds your username and nothing else."
    >
      <svg
        viewBox={`-3 -3 ${size + 6} ${size + 6}`}
        role="img"
        aria-label={`QR code for @${username}`}
        className="mx-auto w-60 rounded-lg bg-white"
        shapeRendering="crispEdges"
      >
        <path d={path} fill="#09090b" />
      </svg>
      <Button
        className="mt-4 w-full"
        onClick={() =>
          void attempt(async () => {
            await navigator.clipboard.writeText(link)
            toast("Link copied")
          })
        }
      >
        <Copy className="size-4" aria-hidden="true" /> Copy link
      </Button>
    </Dialog>
  )
}
