import { limits } from "@whispr/protocol"
import type { Address } from "postal-mime"

export interface OutsideMail {
  from: { name: string; address: string }
  replyTo: string | undefined
  subject: string
  text: string
  html: string | undefined
  files: { name: string; mime: string; data: Uint8Array; cid: string | undefined }[]
  messageId: string | undefined
  /** The mails it answers. */
  answers: string[]
}

const clean = (value: string | undefined, most: number) =>
  // Characters that reorder or hide text could make one address look like another.
  (value ?? "")
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .slice(0, most)
const idsIn = (header: string | undefined) => header?.match(/<[^<>\s]{1,298}>/g) ?? []
/** Anything a page can show and text can't. Most programs send plain writing as HTML too. */
const LOOKS = /<(?:img|table|style|font|hr|h[1-6]|ul|ol|b|strong|i|em|u)\b|\sstyle\s*=/i
const first = (address: Address | undefined) => (address?.group ? address.group[0] : address)

export const loadParser = async () => (await import("postal-mime")).default

/**
 * Reads an email here, so the server never has to. `readHtml` turns a page into plain text.
 * shortcut: a page over 500,000 characters is only kept as text. Save it as a file if people miss it.
 */
export async function readOutside(
  raw: Uint8Array,
  readHtml: (html: string) => string,
): Promise<OutsideMail> {
  const mail = await (await loadParser()).parse(raw)
  const from = first(mail.from)
  const replyTo = clean(first(mail.replyTo?.[0])?.address, 254)
  const text = (mail.text?.trim() ? mail.text : mail.html ? readHtml(mail.html) : "").trim()
  const files: OutsideMail["files"] = mail.attachments.map(
    ({ filename, mimeType, content, contentId }, index) => ({
      name: clean(filename ?? undefined, 200) || `file ${index + 1}`,
      mime: clean(mimeType, 120),
      data:
        typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content),
      cid: clean(contentId?.replace(/^<|>$/g, ""), 300) || undefined,
    }),
  )
  // The start is enough to read. The rest is kept as a file, so nothing is lost.
  if (text.length > limits.mailChars) {
    files.push({
      name: "full text.txt",
      mime: "text/plain",
      data: new TextEncoder().encode(text),
      cid: undefined,
    })
  }
  const { html } = mail
  return {
    from: {
      name: clean(from?.name, 100),
      address: clean(from?.address, 254) || "unknown sender",
    },
    replyTo: replyTo && replyTo !== from?.address ? replyTo : undefined,
    subject: clean(mail.subject, limits.subjectChars),
    text: text.slice(0, limits.mailChars),
    html: html && html.length <= limits.mailHtmlChars && LOOKS.test(html) ? html : undefined,
    files,
    messageId: idsIn(mail.messageId)[0],
    answers: [...idsIn(mail.inReplyTo), ...idsIn(mail.references)],
  }
}
