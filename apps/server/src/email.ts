import { createTransport } from "nodemailer"
import type { Config } from "./config.ts"
import { HttpError } from "./errors.ts"

export interface Email {
  from: { email: string; name: string }
  to: string[]
  subject: string
  text: string
  attachments: { content: string; filename: string; type: string; disposition: "attachment" }[]
  headers: Record<string, string>
}

const later = (message: string) => new HttpError(500, "internal", message)
const tooLarge = () => new HttpError(413, "too_large", "That mail is too large")
const noAnswer = () =>
  later("The email service didn't answer, so this may or may not have been sent")
const refused = () => later("The email service refused this. Try again later.")
/** What the Worker in infrastructure/mail passes on from Cloudflare. */
const REFUSALS: Record<string, () => HttpError> = {
  E_RECIPIENT_PLAN_RESTRICTED: () =>
    new HttpError(403, "forbidden", "This server can't write to that address yet"),
  E_RECIPIENT_NOT_ALLOWED: () =>
    new HttpError(403, "forbidden", "This server can't write to that address yet"),
  E_RECIPIENT_SUPPRESSED: () =>
    new HttpError(403, "forbidden", "That address bounced or refused earlier email"),
  E_CONTENT_TOO_LARGE: tooLarge,
  E_RATE_LIMIT_EXCEEDED: () =>
    new HttpError(429, "rate_limited", "Too much email at once. Try again in a minute."),
  E_DAILY_LIMIT_EXCEEDED: () =>
    new HttpError(429, "rate_limited", "This server has sent all the email it can today"),
}

/** Hands one email to a mail server, which delivers it and tells the sender if it can't. */
async function sendSmtp(
  { MAIL_SEND_URL, MAIL_DOMAIN, MAIL_DKIM_KEY }: Config,
  { from, to, attachments, ...email }: Email,
) {
  const url = new URL(MAIL_SEND_URL!)
  url.searchParams.set("connectionTimeout", "15000")
  url.searchParams.set("socketTimeout", "60000")
  let sent: { messageId: string; rejected: string[] }
  try {
    sent = await createTransport(url.href).sendMail({
      ...email,
      from: { name: from.name, address: from.email },
      to: to.map((address) => ({ name: "", address })),
      attachments: attachments.map(({ content, filename, type }) => ({
        content,
        filename,
        contentType: type,
        encoding: "base64",
      })),
      ...(MAIL_DKIM_KEY && {
        dkim: { domainName: MAIL_DOMAIN!, keySelector: "whispr", privateKey: MAIL_DKIM_KEY },
      }),
    })
  } catch (error) {
    const { code, responseCode } = error as { code?: string; responseCode?: number }
    if (!responseCode) throw noAnswer()
    if (responseCode === 552) throw tooLarge()
    if (code === "EENVELOPE" && responseCode >= 500) {
      throw new HttpError(403, "forbidden", "The email service refused to write to that address")
    }
    throw refused()
  }
  if (sent.rejected.length > 0) {
    const who = sent.rejected.join(", ")
    throw new HttpError(403, "forbidden", `This was sent to everyone except ${who}`)
  }
  return sent.messageId
}

/** Hands one email to whatever sends it, and returns the id that answers will refer to. */
export async function sendEmail(config: Config, email: Email) {
  const { MAIL_SEND_URL, MAIL_SECRET } = config
  if (MAIL_SEND_URL!.startsWith("smtp")) return sendSmtp(config, email)
  let response: Response
  let answer: { messageId?: unknown; code?: unknown }
  try {
    response = await fetch(MAIL_SEND_URL!, {
      method: "POST",
      headers: { authorization: `Bearer ${MAIL_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify(email),
      signal: AbortSignal.timeout(60_000),
      redirect: "error",
    })
    answer = (await response.json()) as typeof answer
  } catch {
    throw noAnswer()
  }
  if (response.ok && typeof answer.messageId === "string") {
    return `<${answer.messageId.replace(/[<>\s]/g, "")}>`
  }
  throw REFUSALS[String(answer.code)]?.() ?? refused()
}
