import type { ReactNode } from "react"

/**
 * A small, fixed set of marks turned straight into React nodes. There is no HTML step, so there is
 * nothing to sanitise.
 */
const TOKEN =
  /```([\s\S]+?)```|`([^`\n]+)`|\*\*(\S(?:[\s\S]*?\S)?)\*\*(?!\*)|~~(\S(?:[\s\S]*?\S)?)~~|(?<![\w*])\*(\S(?:[^*\n]*?\S)?)\*(?![\w*])|(https?:\/\/[^\s<>"']+)|(?<!\w)@([a-z0-9_]{3,24})\b/gi

/** A link as it was written, and any full stop after it that isn't part of it. */
function link(url: string, key: number): ReactNode[] {
  const trailing = /[.,;:!?)\]]+$/.exec(url)?.[0] ?? ""
  const href = url.slice(0, url.length - trailing.length)
  return [
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="[overflow-wrap:anywhere] underline underline-offset-2"
    >
      {href}
    </a>,
    trailing,
  ]
}

/** Only links, for mail: strangers can send 100,000 characters, which TOKEN can take minutes on. */
export const linkText = (text: string): ReactNode[] =>
  text
    .split(/(https?:\/\/[^\s<>"']+)/)
    .flatMap((part, index) => (index % 2 ? link(part, index) : part))

export function richText(text: string, mentions: ReadonlySet<string> = new Set()): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(TOKEN)) {
    const [whole, block, code, bold, strike, italic, url, mention] = match
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const key = match.index
    last = match.index + whole.length
    if (block !== undefined) {
      nodes.push(
        <pre key={key} className="my-1 overflow-x-auto rounded bg-shade p-2 font-mono text-[0.9em]">
          {block.replace(/^\n|\n$/g, "")}
        </pre>,
      )
    } else if (code !== undefined) {
      nodes.push(
        <code key={key} className="rounded bg-shade px-1 font-mono text-[0.9em]">
          {code}
        </code>,
      )
    } else if (bold !== undefined) {
      nodes.push(<strong key={key}>{richText(bold, mentions)}</strong>)
    } else if (strike !== undefined) nodes.push(<s key={key}>{richText(strike, mentions)}</s>)
    else if (italic !== undefined) nodes.push(<em key={key}>{richText(italic, mentions)}</em>)
    else if (url !== undefined) {
      nodes.push(...link(url, key))
    } else if (mention && mentions.has(mention.toLowerCase())) {
      nodes.push(
        <span key={key} className="font-medium text-brand-text">
          @{mention}
        </span>,
      )
    } else nodes.push(whole)
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

export const linksIn = (text: string) =>
  (text.match(/https?:\/\/[^\s<>"']+/g) ?? []).map((url) => url.replace(/[.,;:!?)\]]+$/, ""))
