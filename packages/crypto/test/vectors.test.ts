/**
 * Official MLS working group test vectors, from
 * https://github.com/mlswg/mls-implementations/tree/main/test-vectors
 * filtered to the one ciphersuite Whispr uses.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  bytesToBase64,
  decode,
  defaultKeyPackageEqualityConfig,
  defaultKeyRetentionConfig,
  defaultPaddingConfig,
  getCiphersuiteImpl,
  joinGroup,
  mlsMessageDecoder,
  processMessage,
  unsafeTestingAuthenticationService,
  wireformats,
} from "ts-mls"
import { fillGaps } from "../src/old-browsers.ts"
import { CIPHERSUITE } from "../src/index.ts"

interface Vector {
  external_psks: { psk_id: string; psk: string }[]
  key_package: string
  signature_priv: string
  encryption_priv: string
  init_priv: string
  welcome: string
  initial_epoch_authenticator: string
  epochs: { proposals: string[]; commit: string; epoch_authenticator: string }[]
}
const hex = (value: string) => new Uint8Array(Buffer.from(value, "hex"))
const suites = JSON.parse(
  readFileSync(new URL("./vectors/passive-client.json", import.meta.url), "utf8"),
) as Record<string, Vector[]>

for (const [suite, vectors] of Object.entries(suites)) {
  describe(suite, () => {
    it.each(vectors.map((vector, index) => [index, vector] as const))(
      "vector %i",
      { timeout: 60_000 },
      async (_index, vector) => {
        const context = {
          cipherSuite: await getCiphersuiteImpl(CIPHERSUITE).then(fillGaps),
          authService: unsafeTestingAuthenticationService,
          externalPsks: Object.fromEntries(
            vector.external_psks.map((p) => [bytesToBase64(hex(p.psk_id)), hex(p.psk)]),
          ),
          clientConfig: {
            keyRetentionConfig: defaultKeyRetentionConfig,
            keyPackageEqualityConfig: defaultKeyPackageEqualityConfig,
            paddingConfig: defaultPaddingConfig,
            // Vectors use the full uint64 range for lifetimes.
            lifetimeConfig: {
              maximumTotalLifetime: (1n << 64n) - 1n,
              validateLifetimeOnReceive: false,
            },
          },
        }
        const keyPackage = decode(mlsMessageDecoder, hex(vector.key_package))
        const welcome = decode(mlsMessageDecoder, hex(vector.welcome))
        if (keyPackage?.wireformat !== wireformats.mls_key_package) throw new Error("key package")
        if (welcome?.wireformat !== wireformats.mls_welcome) throw new Error("welcome")
        let state = await joinGroup({
          context,
          welcome: welcome.welcome,
          keyPackage: keyPackage.keyPackage,
          privateKeys: {
            hpkePrivateKey: hex(vector.encryption_priv),
            initPrivateKey: hex(vector.init_priv),
            signaturePrivateKey: hex(vector.signature_priv),
          },
        })
        expect(state.keySchedule.epochAuthenticator).toEqual(
          hex(vector.initial_epoch_authenticator),
        )
        for (const epoch of vector.epochs) {
          for (const data of [...epoch.proposals, epoch.commit]) {
            const message = decode(mlsMessageDecoder, hex(data))
            if (
              message?.wireformat !== wireformats.mls_private_message &&
              message?.wireformat !== wireformats.mls_public_message
            ) {
              throw new Error("framed message")
            }
            state = (await processMessage({ context, state, message })).newState
          }
          expect(state.keySchedule.epochAuthenticator).toEqual(hex(epoch.epoch_authenticator))
        }
      },
    )
  })
}
