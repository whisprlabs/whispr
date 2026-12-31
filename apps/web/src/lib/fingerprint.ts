import { base64ToBytes } from "@whispr/crypto"
import { useEffect, useState } from "react"

/** 80 bits of the key's hash: short enough to compare by eye, too long to forge. */
export async function fingerprint(signatureKey: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    base64ToBytes(signatureKey) as Uint8Array<ArrayBuffer>,
  )
  const hex = [...new Uint8Array(hash).subarray(0, 10)].map((b) => b.toString(16).padStart(2, "0"))
  return hex.join("").toUpperCase().match(/.{4}/g)!.join(" ")
}

export function useFingerprint(signatureKey: string) {
  const [value, setValue] = useState("")
  useEffect(() => void fingerprint(signatureKey).then(setValue), [signatureKey])
  return value
}
