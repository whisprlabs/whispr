import { createHmac, randomInt, timingSafeEqual } from "node:crypto"
import { schema, type Transaction } from "@whispr/database"
import { and, eq, gt, lt, sql } from "drizzle-orm"
import type { Config } from "./config.ts"
import type { Context } from "./context.ts"
import { sendEmail } from "./email.ts"
import { HttpError } from "./errors.ts"

const { emailCodes } = schema
type Purpose = (typeof emailCodes.$inferSelect)["purpose"]
const TRIES = 5
const MINUTES = 15

export const offersRecoveryEmail = ({ RECOVERY_KEY, MAIL_SEND_URL }: Config) =>
  !!(RECOVERY_KEY && MAIL_SEND_URL)

const keyed = ({ RECOVERY_KEY }: Config, ...parts: string[]) =>
  createHmac("sha256", RECOVERY_KEY!).update(JSON.stringify(parts)).digest("base64url")
/**
 * All that is kept of an address. It can be compared with one that someone types, and not turned
 * back into it. Two accounts with the same address have nothing in common to see.
 */
export const fingerprint = (config: Config, userId: string, address: string) =>
  keyed(config, "address", userId, address.toLowerCase())

/** Mails a code to an address, which is forgotten again as soon as it is on its way. */
export async function sendCode(ctx: Context, userId: string, purpose: Purpose, address: string) {
  const { db, config } = ctx
  const code = String(randomInt(100_000_000)).padStart(8, "0")
  const row = {
    fingerprint: fingerprint(config, userId, address),
    codeHash: keyed(config, "code", userId, purpose, code),
    tries: 0,
    expiresAt: new Date(Date.now() + MINUTES * 60_000),
  }
  await db
    .insert(emailCodes)
    .values({ userId, purpose, ...row })
    .onConflictDoUpdate({ target: [emailCodes.userId, emailCodes.purpose], set: row })
  const what =
    purpose === "add"
      ? "Enter this code in Whispr to use this address for getting back into your account:"
      : "Enter this code in Whispr to choose a new password:"
  await sendEmail(config, {
    from: { email: `noreply@${config.MAIL_DOMAIN!}`, name: "Whispr" },
    to: [address],
    subject: "Your Whispr code",
    text: `${what}\n\n${code}\n\nIt works for ${MINUTES} minutes. Don't give it to anyone, and nobody from Whispr will ask for it.\n\nIf you didn't ask for this, you can ignore it. Nothing changes without the code.`,
    attachments: [],
    headers: {},
  })
}

const wrong = () =>
  new HttpError(401, "unauthorized", "That code doesn't match, or it's too old. Ask for a new one.")

/** Counts the attempt whatever happens next, and returns whose address the code was sent to. */
export async function checkCode(ctx: Context, userId: string, purpose: Purpose, code: string) {
  const { db, config } = ctx
  const [row] = await db
    .update(emailCodes)
    .set({ tries: sql`${emailCodes.tries} + 1` })
    .where(
      and(
        eq(emailCodes.userId, userId),
        eq(emailCodes.purpose, purpose),
        lt(emailCodes.tries, TRIES),
        gt(emailCodes.expiresAt, new Date()),
      ),
    )
    .returning()
  const given = Buffer.from(keyed(config, "code", userId, purpose, code))
  if (!row || !timingSafeEqual(given, Buffer.from(row.codeHash))) throw wrong()
  return row
}
/** A code works once, even when it arrives twice at the same moment. */
export async function spendEmailCode(tx: Transaction, { codeHash }: { codeHash: string }) {
  const spent = await tx.delete(emailCodes).where(eq(emailCodes.codeHash, codeHash)).returning()
  if (spent.length === 0) throw wrong()
}
export const noSuchCode = wrong
