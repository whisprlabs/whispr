const DROP =
  "script,noscript,template,iframe,frame,frameset,object,embed,applet,link,meta,base,title,svg,math,canvas,audio,video,input,button,select,textarea,dialog"
const KEEP = new Set(
  "align alt bgcolor border cellpadding cellspacing class color colspan dir face height id lang rowspan size start style type valign width".split(
    " ",
  ),
)
/** Holds whatever gets past the rest of this file: no scripts, and nothing from any server. */
const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'"
const LOOK =
  "html{color-scheme:light;background:#fff;color:#1a1a1a}body{margin:16px;font:15px/1.6 system-ui,sans-serif;overflow-wrap:break-word}img{max-width:100%;height:auto}"

/** Where the text of a link claims to go, if it names an address. */
const claimed = (text: string) => /(?:[a-z0-9-]+\.)+[a-z]{2,}/i.exec(text)?.[0].toLowerCase()
const bare = (host: string) => host.replace(/^www\./, "")

/**
 * A page for a frame, from HTML that a stranger wrote. Parsing it here runs and loads nothing.
 * `pictures` are the ones that came with the mail. `left` says whether any from the web were left
 * out, because loading one tells the sender when and where the mail was opened.
 */
export function safeHtml(html: string, pictures: ReadonlyMap<string, string>) {
  const { head, body } = new DOMParser().parseFromString(html, "text/html")
  let left = false
  const still = (css: string) =>
    css
      .replace(/@import[^;]*;?/gi, " ")
      .replace(/url\((?!\s*["']?data:)[^)]*\)?/gi, () => ((left = true), "none"))
  for (const root of [head, body]) for (const node of root.querySelectorAll(DROP)) node.remove()

  for (const node of [body, ...body.querySelectorAll("*")]) {
    const href = node.getAttribute("href")
    const src = node.getAttribute("src")?.trim()
    for (const { name } of [...node.attributes]) if (!KEEP.has(name)) node.removeAttribute(name)
    const style = node.getAttribute("style")
    if (style) node.setAttribute("style", still(style))

    if (node.tagName === "IMG" && src) {
      const picture = /^cid:/i.test(src)
        ? pictures.get(src.slice(4))
        : /^data:image\/(png|jpe?g|gif|webp)[;,]/i.test(src) && src
      if (picture) node.setAttribute("src", picture)
      else left = true
    }
    if (node.tagName === "A" && href && URL.canParse(href)) {
      const { protocol, hostname } = new URL(href)
      if (!/^(https?|mailto|tel):$/.test(protocol)) continue
      node.setAttribute("href", href)
      node.setAttribute("title", href)
      node.setAttribute("target", "_blank")
      node.setAttribute("rel", "noopener noreferrer nofollow")
      const says = hostname && claimed(node.textContent.slice(0, 300))
      // The text can claim to lead somewhere else.
      if (says && bare(says) !== bare(hostname)) node.append(` (${hostname})`)
    }
  }
  const styles = [...head.querySelectorAll("style"), ...body.querySelectorAll("style")]
  for (const style of styles) style.textContent = still(style.textContent)
  const ours = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>${LOOK}</style>`
  const theirs = [...head.querySelectorAll("style")].map((style) => style.outerHTML).join("")
  return { page: `<!doctype html><html><head>${ours}${theirs}</head>${body.outerHTML}`, left }
}
