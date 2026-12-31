import type { Attachment } from "@whispr/protocol"
import { Download, X } from "lucide-react"
import { Dialog } from "radix-ui"
import { attempt } from "../lib/client.ts"
import { saveFile } from "../lib/media.ts"
import { IconButton } from "./kit.tsx"

export function Viewer({
  url,
  file,
  onClose,
}: {
  url: string
  file: Attachment
  onClose: () => void
}) {
  return (
    <Dialog.Root open onOpenChange={onClose}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/90" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col p-[env(safe-area-inset-top)_env(safe-area-inset-right)_env(safe-area-inset-bottom)_env(safe-area-inset-left)] text-white"
        >
          <header className="flex items-center gap-2 p-3">
            <Dialog.Title className="min-w-0 flex-1 truncate px-2 text-sm">
              {file.name}
            </Dialog.Title>
            <IconButton
              label="Save"
              className="!text-white hover:!bg-white/15"
              onClick={() => void attempt(() => saveFile(file))}
            >
              <Download aria-hidden="true" />
            </IconButton>
            <Dialog.Close asChild>
              <IconButton label="Close" className="!text-white hover:!bg-white/15">
                <X aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="grid min-h-0 flex-1 place-items-center p-3">
            <img
              src={url}
              alt={file.name}
              width={file.width}
              height={file.height}
              className="h-auto max-h-full w-auto max-w-full object-contain"
            />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
