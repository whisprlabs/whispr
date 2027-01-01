import type { NewPasskey, UsedPasskey } from "@whispr/protocol"
import { isApp } from "./platform.ts"

/** They belong to a web address, and the apps don't have one. */
export const canUsePasskeys =
  !isApp &&
  "PublicKeyCredential" in window &&
  "parseCreationOptionsFromJSON" in PublicKeyCredential &&
  "parseRequestOptionsFromJSON" in PublicKeyCredential

/** The browser's own errors are written for developers. */
async function ask<T>(request: Promise<Credential | null>): Promise<T> {
  try {
    return ((await request) as PublicKeyCredential).toJSON() as T
  } catch (error) {
    const { name } = error as Error
    throw new Error(
      name === "InvalidStateError"
        ? "There's already a passkey for your account here."
        : name === "NotAllowedError"
          ? "No passkey was used. Try again when you're ready."
          : "This browser couldn't use a passkey.",
      { cause: error },
    )
  }
}
export const createPasskey = (options: PublicKeyCredentialCreationOptionsJSON) =>
  ask<NewPasskey>(
    navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    }),
  )
export const getPasskey = (options: PublicKeyCredentialRequestOptionsJSON) =>
  ask<UsedPasskey>(
    navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    }),
  )
