import { argon2, createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"

const derive = promisify(argon2)
// OWASP's recommended Argon2id minimum.
const cost = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 }

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16)
  const hash = await derive("argon2id", { ...cost, message: password, nonce })
  return ["argon2id", nonce.toString("base64"), hash.toString("base64")].join("$")
}

const decoy = hashPassword(randomBytes(16).toString("hex"))

/** Does the same work when there is no account, so timing does not reveal which names exist. */
export async function verifyPassword(password: string, stored: string | undefined) {
  const [, nonce, expected] = (stored ?? (await decoy)).split("$")
  const actual = await derive("argon2id", {
    ...cost,
    message: password,
    nonce: Buffer.from(nonce!, "base64"),
  })
  return timingSafeEqual(actual, Buffer.from(expected!, "base64")) && stored !== undefined
}

/** For values that are already high entropy, such as tokens and recovery codes. */
export const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url")
export const newToken = () => randomBytes(32).toString("base64url")

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
/** 80 random bits, without characters that are easy to misread. */
export function newRecoveryCode(): string {
  const chars = Array.from(randomBytes(16), (byte) => ALPHABET[byte % 32])
  return chars.join("").replace(/(.{4})(?=.)/g, "$1-")
}
export const hashRecoveryCode = (code: string) =>
  sha256(code.toUpperCase().replace(/[^A-Z0-9]/g, ""))
