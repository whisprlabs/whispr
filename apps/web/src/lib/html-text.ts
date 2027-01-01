const DROP =
  'head,style,script,template,noscript,iframe,object,svg,[hidden],[style*="display:none" i],[style*="display: none" i]'
const BLOCK = new Set(
  "ADDRESS ARTICLE BLOCKQUOTE DIV DL DT DD FOOTER FORM HEADER HR LI MAIN OL PRE SECTION TABLE TR UL".split(
    " ",
  ),
)
const SPACED = new Set("P H1 H2 H3 H4 H5 H6".split(" "))

/**
 * What an email made of HTML says, without showing any HTML. A parsed document that is never put on
 * a page runs no scripts and loads no pictures, so the sender can't tell that it was opened.
 */
export function htmlText(html: string): string {
  const { body } = new DOMParser().parseFromString(html, "text/html")
  for (const node of body.querySelectorAll(DROP)) node.remove()
  return read(body)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function read(node: Node): string {
  if (node instanceof Text) return node.data.replace(/\s+/g, " ")
  if (!(node instanceof Element)) return ""
  if (node.tagName === "BR") return "\n"
  if (node.tagName === "IMG") return node.getAttribute("alt") ?? ""
  const text = [...node.childNodes].map(read).join("")
  if (node instanceof HTMLAnchorElement && /^https?:$/.test(node.protocol)) {
    // Shown next to its text, because the text can claim to lead somewhere else.
    const said = text.trim()
    return !said || said === node.href ? ` ${node.href} ` : `${text} (${node.href})`
  }
  if (SPACED.has(node.tagName)) return `\n\n${text}\n\n`
  if (node.tagName === "LI") return `\n- ${text}`
  if (node.tagName === "TD" || node.tagName === "TH") return `${text} `
  return BLOCK.has(node.tagName) ? `\n${text}\n` : text
}
