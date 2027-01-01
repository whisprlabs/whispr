import { limits } from "@whispr/protocol"
import type { Address } from "postal-mime"

export interface OutsideMail {
  from: { name: string; address: string }
  replyTo: string | undefined
  subject: string
  text: string
  files: { name: string; mime: string; data: Uint8Array }[]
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
const first = (address: Address | undefined) => (address?.group ? address.group[0] : address)

export const loadParser = async () => (await import("postal-mime")).default

/** Reads an email here, so the server never has to. `readHtml` turns a page into plain text. */
export async function readOutside(
  raw: Uint8Array,
  readHtml: (html: string) => string,
): Promise<OutsideMail> {
  const mail = await (await loadParser()).parse(raw)
  const from = first(mail.from)
  const replyTo = clean(first(mail.replyTo?.[0])?.address, 254)
  const text = (mail.text?.trim() ? mail.text : mail.html ? readHtml(mail.html) : "").trim()
  const files = mail.attachments.map(({ filename, mimeType, content }, index) => ({
    name: clean(filename ?? undefined, 200) || `file ${index + 1}`,
    mime: clean(mimeType, 120),
    data: typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content),
  }))
  // The start is enough to read. The rest is kept as a file, so nothing is lost.
  if (text.length > limits.mailChars) {
    files.push({
      name: "full text.txt",
      mime: "text/plain",
      data: new TextEncoder().encode(text),
    })
  }
  return {
    from: {
      name: clean(from?.name, 100),
      address: clean(from?.address, 254) || "unknown sender",
    },
    replyTo: replyTo && replyTo !== from?.address ? replyTo : undefined,
    subject: clean(mail.subject, limits.subjectChars),
    text: text.slice(0, limits.mailChars),
    files,
    messageId: idsIn(mail.messageId)[0],
    answers: [...idsIn(mail.inReplyTo), ...idsIn(mail.references)],
  }
}
