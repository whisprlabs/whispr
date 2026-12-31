import type { Conversation } from "@whispr/sdk"
import { useNavigate } from "react-router"
import { attempt, client, useApp } from "../lib/client.ts"
import { peerOf, relative, titleOf } from "../lib/format.ts"
import { Avatar } from "../ui/avatar.tsx"
import { Button, Empty } from "../ui/kit.tsx"
import { isRequest } from "./shell.tsx"

export function Requests() {
  const navigate = useNavigate()
  const { me, conversations } = useApp()
  const requests = conversations.filter((c) => isRequest(c, me!.id))
  return (
    <div className="mx-auto h-full max-w-2xl overflow-y-auto px-4 py-6">
      <h1 className="text-lg font-semibold">Message requests</h1>
      <p className="mt-1 mb-4 text-sm text-muted">
        People you haven't talked to before. They can't see that you've read anything until you
        accept.
      </p>
      {requests.length === 0 ? (
        <Empty title="No requests">First messages from new people wait here.</Empty>
      ) : (
        <ul className="divide-y">
          {requests.map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                onClick={() => void navigate(`/c/${conversation.id}`)}
                className="flex w-full items-center gap-3 py-3 text-left hover:bg-surface"
              >
                <Avatar user={peerOf(conversation, me!.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {titleOf(conversation, me!.id)}{" "}
                    <span className="font-normal text-muted">
                      @{peerOf(conversation, me!.id)?.username}
                    </span>
                  </span>
                  <span className="block truncate text-sm text-muted">
                    {conversation.last?.body || "Wants to talk to you"}
                  </span>
                </span>
                {conversation.last && (
                  <time className="text-xs text-muted">{relative(conversation.last.at)}</time>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function RequestBar({ conversation }: { conversation: Conversation }) {
  const navigate = useNavigate()
  const me = useApp((state) => state.me)!
  const peer = peerOf(conversation, me.id)
  const leave = (action: () => Promise<unknown>) =>
    void attempt(async () => {
      await action()
      await client.sync()
      await client.forget(conversation.id)
      void navigate("/requests")
    })
  return (
    <div className="space-y-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <p className="text-center text-sm text-muted">
        {peer?.displayName ?? "Someone"} wants to talk to you. If you accept, they can message you
        freely and see when you've read things.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          variant="danger"
          onClick={() =>
            leave(async () => {
              if (peer) await client.api.block(peer.id)
              await client.api.decline(conversation.id)
            })
          }
        >
          Block
        </Button>
        <Button onClick={() => leave(() => client.api.decline(conversation.id))}>Decline</Button>
        <Button
          variant="primary"
          onClick={() =>
            void attempt(() =>
              client.change(conversation.id, () => client.api.accept(conversation.id)),
            )
          }
        >
          Accept
        </Button>
      </div>
    </div>
  )
}
