export interface TrustedDevice {
  userId: string
  deviceId: string
  key: string
}

/**
 * Twelve groups of five digits covering every device key of both people. Both sides compute the
 * same number, and it changes whenever either side gains, loses or replaces a device.
 */
export async function safetyNumber(devices: TrustedDevice[]): Promise<string[]> {
  const canonical = devices
    .map((d) => `${d.userId}:${d.deviceId}:${d.key}`)
    .sort()
    .join("\n")
  const input = new TextEncoder().encode(`whispr safety number v1\n${canonical}`)
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-512", input))
  return Array.from({ length: 12 }, (_, group) => {
    const chunk = digest.subarray(group * 5, group * 5 + 5)
    const value = chunk.reduce((total, byte) => total * 256 + byte, 0)
    return String(value % 100_000).padStart(5, "0")
  })
}
