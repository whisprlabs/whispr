import { base64ToBytes, bytesToBase64, toBufferSource } from "ts-mls"

const aes = (key: Uint8Array, usage: KeyUsage) =>
  crypto.subtle.importKey("raw", toBufferSource(key), "AES-GCM", false, [usage])

/** Each file gets its own random key, which only ever travels inside an MLS message. */
export async function encryptFile(plain: Uint8Array) {
  const key = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await aes(key, "encrypt"),
    toBufferSource(plain),
  )
  return { data: new Uint8Array(sealed), key: bytesToBase64(key), iv: bytesToBase64(iv) }
}

export async function decryptFile(sealed: Uint8Array, key: string, iv: string) {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toBufferSource(base64ToBytes(iv)) },
    await aes(base64ToBytes(key), "decrypt"),
    toBufferSource(sealed),
  )
  return new Uint8Array(plain)
}

/** A backup is one encrypted file. Its key is random, so there is no weak passphrase to guess. */
export async function sealBackup(json: string) {
  const { data, key, iv } = await encryptFile(new TextEncoder().encode(json))
  return { file: JSON.stringify({ whisprBackup: 1, iv, data: bytesToBase64(data) }), key }
}

export async function openBackup(file: string, key: string): Promise<string> {
  const parsed = JSON.parse(file) as { whisprBackup?: number; iv?: string; data?: string }
  if (parsed.whisprBackup !== 1 || !parsed.iv || !parsed.data) {
    throw new Error("This is not a Whispr backup")
  }
  return new TextDecoder().decode(
    await decryptFile(base64ToBytes(parsed.data), key.trim(), parsed.iv),
  )
}
