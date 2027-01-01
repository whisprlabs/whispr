/**
 * Mail is sealed once, and the key to it is sealed to each device with HPKE (RFC 9180). Unlike MLS
 * this needs no group, so a mail can wait for weeks, and the server can seal email from outside.
 *
 * shortcut: a device's mail key never changes, so someone who steals it can open every mail sealed
 * to it that they also have a copy of. Replace the key every few weeks if that matters.
 */
import { base64ToBytes, bytesToBase64, toBufferSource } from "ts-mls"
import { decryptFile, encryptFile } from "./attachments.ts"
import { CryptoError, cipherSuite, type DeviceIdentity } from "./mls.ts"

const utf8 = new TextEncoder()
const INFO = utf8.encode("whispr mail v1")
const ENC = 32
const SIGNATURE = 64
/** Says what follows, and only a sealed mail's own first byte is trusted to say it. */
const OUTSIDE = 0
const SIGNED = 1

export interface MailKey {
  publicKey: string
  privateKey: Uint8Array
  /** Ties the key to the device, so a server can't hand out one of its own. */
  signature: string
}

const join = (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
const keyClaim = (deviceId: string, key: string) =>
  utf8.encode(`whispr mail key v1\n${deviceId}\n${key}`)
const mailClaim = async (mailId: string, content: Uint8Array) => {
  const digest = await crypto.subtle.digest("SHA-256", toBufferSource(content))
  return utf8.encode(`whispr mail v1\n${mailId}\n${bytesToBase64(new Uint8Array(digest))}`)
}
const aad = (mailId: string, deviceId: string) => utf8.encode(`${mailId}\n${deviceId}`)

async function verify(signatureKey: string, claim: Uint8Array, signature: Uint8Array) {
  const { signature: ed25519 } = await cipherSuite()
  try {
    return await ed25519.verify(base64ToBytes(signatureKey), claim, signature)
  } catch {
    return false
  }
}

export async function createMailKey({ deviceId, privateKey }: DeviceIdentity): Promise<MailKey> {
  const { hpke, signature } = await cipherSuite()
  const pair = await hpke.generateKeyPair()
  const publicKey = bytesToBase64(await hpke.exportPublicKey(pair.publicKey))
  return {
    publicKey,
    privateKey: await hpke.exportPrivateKey(pair.privateKey),
    signature: bytesToBase64(await signature.sign(privateKey, keyClaim(deviceId, publicKey))),
  }
}

export const isMailKeyOf = (deviceId: string, signatureKey: string, key: string, proof: string) =>
  verify(signatureKey, keyClaim(deviceId, key), base64ToBytes(proof))

async function seal(
  mailId: string,
  packet: Uint8Array,
  devices: { id: string; mailKey: string }[],
) {
  const { hpke } = await cipherSuite()
  const { data, key, iv } = await encryptFile(packet)
  const secret = join(base64ToBytes(key), base64ToBytes(iv))
  const keys = await Promise.all(
    devices.map(async ({ id, mailKey }) => {
      const to = await hpke.importPublicKey(base64ToBytes(mailKey))
      const { enc, ct } = await hpke.seal(to, secret, INFO, aad(mailId, id))
      return { deviceId: id, sealedKey: bytesToBase64(join(enc, ct)) }
    }),
  )
  return { data, keys }
}

/** The signature covers the mail's id, so a recipient can't pass it on as if it was sent to others. */
export async function sealMail(
  identity: DeviceIdentity,
  mailId: string,
  content: Uint8Array,
  devices: { id: string; mailKey: string }[],
) {
  const { signature } = await cipherSuite()
  const signed = await signature.sign(identity.privateKey, await mailClaim(mailId, content))
  return seal(mailId, join(Uint8Array.of(SIGNED), signed, content), devices)
}

/** For email that arrived readable. Nobody signed it, and it says so for as long as it exists. */
export const sealOutsideMail = (
  mailId: string,
  raw: Uint8Array,
  devices: { id: string; mailKey: string }[],
) => seal(mailId, join(Uint8Array.of(OUTSIDE), raw), devices)

/** Pass the sender's pinned key, or null when it claims to come from outside. */
export async function openMail(
  deviceId: string,
  privateKey: Uint8Array,
  mailId: string,
  sealedKey: string,
  data: Uint8Array,
  signatureKey: string | null,
): Promise<Uint8Array> {
  const { hpke } = await cipherSuite()
  const wrapped = base64ToBytes(sealedKey)
  const secret = await hpke.open(
    await hpke.importPrivateKey(privateKey),
    wrapped.slice(0, ENC),
    wrapped.slice(ENC),
    INFO,
    aad(mailId, deviceId),
  )
  const packet = await decryptFile(
    data,
    bytesToBase64(secret.slice(0, 32)),
    bytesToBase64(secret.slice(32)),
  )
  if (signatureKey === null) {
    if (packet[0] !== OUTSIDE) throw new CryptoError("Mail is missing its sender")
    return packet.slice(1)
  }
  const content = packet.slice(1 + SIGNATURE)
  const signed = packet.slice(1, 1 + SIGNATURE)
  if (
    packet[0] !== SIGNED ||
    !(await verify(signatureKey, await mailClaim(mailId, content), signed))
  ) {
    throw new CryptoError("Mail was not signed by its sender")
  }
  return content
}
