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
/** What the Worker in infrastructure/mail passes on from Cloudflare. */
const REFUSALS: Record<string, () => HttpError> = {
  E_RECIPIENT_PLAN_RESTRICTED: () =>
    new HttpError(403, "forbidden", "This server can't write to that address yet"),
  E_RECIPIENT_NOT_ALLOWED: () =>
    new HttpError(403, "forbidden", "This server can't write to that address yet"),
  E_RECIPIENT_SUPPRESSED: () =>
    new HttpError(403, "forbidden", "That address bounced or refused earlier email"),
  E_CONTENT_TOO_LARGE: () => new HttpError(413, "too_large", "That mail is too large"),
  E_RATE_LIMIT_EXCEEDED: () =>
    new HttpError(429, "rate_limited", "Too much email at once. Try again in a minute."),
  E_DAILY_LIMIT_EXCEEDED: () =>
    new HttpError(429, "rate_limited", "This server has sent all the email it can today"),
}

/** Hands one email to whatever sends it, and returns the id that answers will refer to. */
export async function sendEmail({ MAIL_SEND_URL, MAIL_SECRET }: Config, email: Email) {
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
    throw later("The email service didn't answer, so this may or may not have been sent")
  }
  if (response.ok && typeof answer.messageId === "string") {
    return `<${answer.messageId.replace(/[<>\s]/g, "")}>`
  }
  throw (
    REFUSALS[String(answer.code)]?.() ?? later("The email service refused this. Try again later.")
  )
}
