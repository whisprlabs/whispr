import { bytesToBase64 } from "@whispr/crypto"
import type { Mail } from "@whispr/sdk"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useMemo, useRef } from "react"
import { client } from "../lib/client.ts"
import { mediaKind } from "../lib/media-kind.ts"
import { isApp } from "../lib/platform.ts"
import { safeHtml } from "../lib/safe-html.ts"

const NONE = new Map<string, string>()

/**
 * A mail's HTML, in a frame that can't run scripts, send forms or reach any server. It counts as
 * our own page only so that we can measure it: without scripts, it can't make use of that.
 */
export function MailPage({
  html,
  title,
  files = [],
  mine = false,
}: {
  html: string
  title: string
  files?: Mail["files"]
  mine?: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const inside = files.filter(({ cid, mime }) => cid && mediaKind(mime) === "image")
  const pictures = useQuery({
    queryKey: ["mail-pictures", ...inside.map((file) => file.id)],
    queryFn: async () =>
      new Map(
        await Promise.all(
          inside.map(async ({ id, cid, mime }) => {
            const data = bytesToBase64(await client.mail.openFile(id))
            return [cid!, `data:${mime};base64,${data}`] as const
          }),
        ),
      ),
    enabled: inside.length > 0,
    retry: false,
    gcTime: 0,
  })
  const waiting = inside.length > 0 && pictures.isPending
  const { page, left } = useMemo(() => safeHtml(html, pictures.data ?? NONE), [html, pictures.data])

  function fit() {
    const element = frame.current
    const root = element?.contentDocument?.documentElement
    if (!root) return
    // From nothing, so that a page made to fill its window can't keep growing.
    element.style.height = "0"
    const sideways = root.scrollWidth > root.clientWidth ? 18 : 0
    element.style.height = `${root.scrollHeight + sideways}px`
  }
  useEffect(() => {
    const element = frame.current
    if (!element) return
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return
      width = element.clientWidth
      fit()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [waiting])

  function loaded() {
    fit()
    if (!isApp) return
    // The apps open links in the browser, but only ones that are clicked outside of frames.
    frame.current?.contentDocument?.addEventListener("click", (event) => {
      const link = (event.target as Element).closest?.("a[href]")
      if (!link) return
      event.preventDefault()
      const copy = link.cloneNode() as HTMLAnchorElement
      document.body.append(copy)
      copy.click()
      copy.remove()
    })
  }

  if (waiting) return null
  return (
    <div>
      <iframe
        ref={frame}
        title={title}
        srcDoc={page}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        onLoad={loaded}
        className="block h-40 w-full rounded-lg border bg-white"
      />
      {left && (
        <p className="mt-2 text-xs text-muted">
          {mine
            ? "Pictures from the web are sent, but aren't shown here."
            : "Pictures from the web aren't shown. Loading them would tell the sender that you opened this."}
        </p>
      )}
    </div>
  )
}
