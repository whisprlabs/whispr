import { base64ToBytes, bytesToBase64 } from "@whispr/crypto"

export interface Sealed {
  iv: Uint8Array<ArrayBuffer>
  data: ArrayBuffer
}

const RAW = 1
const JSON_VALUE = 0

function serialize(value: unknown): Uint8Array<ArrayBuffer> {
  const raw = value instanceof Uint8Array
  const body = raw
    ? value
    : new TextEncoder().encode(
        JSON.stringify(value, (_key, item: unknown) =>
          item instanceof Uint8Array ? { $bytes: bytesToBase64(item) } : item,
        ),
      )
  const bytes = new Uint8Array(body.length + 1)
  bytes[0] = raw ? RAW : JSON_VALUE
  bytes.set(body, 1)
  return bytes
}

function deserialize(bytes: Uint8Array): unknown {
  if (bytes[0] === RAW) return bytes.slice(1)
  return JSON.parse(new TextDecoder().decode(bytes.subarray(1)), (_key, item: unknown) =>
    item && typeof item === "object" && "$bytes" in item
      ? base64ToBytes(item.$bytes as string)
      : item,
  )
}

/** Encrypts what either store keeps on this device. */
export const sealer = (key: CryptoKey) => ({
  async seal(value: unknown): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, serialize(value))
    return { iv, data }
  },
  async open<T>({ iv, data }: { iv: BufferSource; data: BufferSource }): Promise<T> {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data)
    return deserialize(new Uint8Array(plain)) as T
  },
})
