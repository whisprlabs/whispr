import { Button } from "./kit.tsx"

/** Asks about an address that looks mistyped. */
export const Mistyped = ({
  meant,
  onUse,
  onKeep,
}: {
  meant: string
  onUse: () => void
  onKeep: () => void
}) => (
  <div role="alert" className="mt-2 text-sm">
    <p className="[overflow-wrap:anywhere]">
      Did you mean <strong className="font-medium">{meant}</strong>?
    </p>
    <div className="mt-2 flex flex-wrap gap-2">
      <Button variant="primary" className="max-md:min-h-11" onClick={onUse}>
        Yes, use that
      </Button>
      <Button className="max-md:min-h-11" onClick={onKeep}>
        No, keep mine
      </Button>
    </div>
  </div>
)
