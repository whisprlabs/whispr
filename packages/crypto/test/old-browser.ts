/** Makes this look like Chrome before 133, whose own crypto has neither of the curves we use. */
const missing = /^(Ed25519|X25519)$/
const nameOf = (value: unknown) =>
  typeof value === "string" ? value : (value as { name?: string } | undefined)?.name

export function forgetCurves() {
  const { subtle } = crypto
  const generateKey = subtle.generateKey.bind(subtle) as (...args: unknown[]) => unknown
  const importKey = subtle.importKey.bind(subtle) as (...args: unknown[]) => unknown
  const refuse =
    (method: typeof generateKey, at: number) =>
    (...args: unknown[]) =>
      missing.test(nameOf(args[at]) ?? "")
        ? Promise.reject(new DOMException("Unrecognized name.", "NotSupportedError"))
        : method(...args)
  Object.assign(subtle, { generateKey: refuse(generateKey, 0), importKey: refuse(importKey, 2) })
  return () => Object.assign(subtle, { generateKey, importKey })
}
