/**
 * Chrome learned X25519 in version 133 and Ed25519 in 137, and the MLS library only ever asks the
 * browser for them. Where one is missing, this uses the same algorithm written in JavaScript.
 */
import { Aes128Gcm, CipherSuite, HkdfSha256 } from "@hpke/core"
import { DhkemX25519HkdfSha256 } from "@hpke/dhkem-x25519"
import { ed25519 } from "@noble/curves/ed25519.js"
import {
  toBufferSource,
  type CiphersuiteImpl,
  type Hpke,
  type PrivateKey,
  type PublicKey,
  type Signature,
} from "ts-mls"

const has = (name: string, uses: KeyUsage[]) =>
  crypto.subtle.generateKey(name, false, uses).then(
    () => true,
    () => false,
  )

const signature: Signature = {
  // A browser that knows Ed25519 wraps the same 32 bytes in a longer format.
  sign: (key, message) => Promise.resolve(ed25519.sign(message, key.slice(-32))),
  // As strict as browsers are, so everyone in a group agrees on what counts as signed.
  verify: (key, message, signed) =>
    Promise.resolve(ed25519.verify(signed, message, key, { zip215: false })),
  keygen: () => {
    const { secretKey, publicKey } = ed25519.keygen()
    return Promise.resolve({ signKey: secretKey, publicKey })
  },
}

function keyExchange(native: Hpke): Hpke {
  const kem = new DhkemX25519HkdfSha256()
  const suite = new CipherSuite({ kem, kdf: new HkdfSha256(), aead: new Aes128Gcm() })
  const buffer = (bytes: Uint8Array = new Uint8Array()) => toBufferSource(bytes)
  const bytes = async (made: Promise<ArrayBuffer>) => new Uint8Array(await made)
  const pair = async (made: Promise<CryptoKeyPair>) => {
    const { privateKey, publicKey } = await made
    return { privateKey: privateKey as PrivateKey, publicKey: publicKey as PublicKey }
  }
  return {
    ...native,
    open: (recipientKey, enc, sealed, info, aad) =>
      bytes(
        suite.open(
          { recipientKey, enc: buffer(enc), info: buffer(info) },
          buffer(sealed),
          buffer(aad),
        ),
      ),
    async seal(recipientPublicKey, plain, info, aad) {
      const to = { recipientPublicKey, info: buffer(info) }
      const { ct, enc } = await suite.seal(to, buffer(plain), buffer(aad))
      return { ct: new Uint8Array(ct), enc: new Uint8Array(enc) }
    },
    async exportSecret(recipientPublicKey, context, length, info) {
      const sender = await suite.createSenderContext({ recipientPublicKey, info: buffer(info) })
      const secret = await bytes(sender.export(buffer(context), length))
      return { enc: new Uint8Array(sender.enc), secret }
    },
    async importSecret(recipientKey, context, enc, length, info) {
      const from = { recipientKey, enc: buffer(enc), info: buffer(info) }
      const recipient = await suite.createRecipientContext(from)
      return bytes(recipient.export(buffer(context), length))
    },
    importPrivateKey: async (raw) => (await kem.deserializePrivateKey(buffer(raw))) as PrivateKey,
    importPublicKey: async (raw) => (await kem.deserializePublicKey(buffer(raw))) as PublicKey,
    exportPrivateKey: (key) => bytes(kem.serializePrivateKey(key)),
    exportPublicKey: (key) => bytes(kem.serializePublicKey(key)),
    deriveKeyPair: (seed) => pair(kem.deriveKeyPair(buffer(seed))),
    generateKeyPair: () => pair(kem.generateKeyPair()),
  }
}

export async function fillGaps(suite: CiphersuiteImpl): Promise<CiphersuiteImpl> {
  const [signs, exchanges] = await Promise.all([
    has("Ed25519", ["sign", "verify"]),
    has("X25519", ["deriveBits"]),
  ])
  return {
    ...suite,
    signature: signs ? suite.signature : signature,
    hpke: exchanges ? suite.hpke : keyExchange(suite.hpke),
  }
}
