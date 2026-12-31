# Encryption protocol selection

Decided before implementation, December 2026.

**Whispr uses Messaging Layer Security (MLS, [RFC 9420](https://www.rfc-editor.org/rfc/rfc9420)) through [`ts-mls`](https://github.com/LukaJCB/ts-mls), for DMs and groups alike.** A DM is an MLS group containing every approved device of two people.

## What was compared

| Option                               | License    | Browser                | Groups and multi-device            | Verdict                                                                          |
| ------------------------------------ | ---------- | ---------------------- | ---------------------------------- | -------------------------------------------------------------------------------- |
| `ts-mls` 2.x (RFC 9420)              | MIT        | Yes, WebCrypto         | Native, one tree of devices        | **Chosen**                                                                       |
| `@signalapp/libsignal-client`        | AGPL-3.0   | No, Node native module | Pairwise sessions plus Sender Keys | No browser build                                                                 |
| `@wireapp/core-crypto` (OpenMLS)     | GPL-3.0    | Yes, WASM              | Native                             | Strong option. Heavier, and its API is shaped around Wire's own delivery service |
| `@matrix-org/matrix-sdk-crypto-wasm` | Apache-2.0 | Yes, WASM              | Megolm                             | Weaker group forward secrecy, tied to Matrix events                              |

## Ciphersuite

`MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519` (0x0001), the suite RFC 9420 makes mandatory. It is covered by the MLS working group's official test vectors, which run in `packages/crypto/test/vectors.test.ts`.

The suite is fixed in code. There is no negotiation, so there is nothing to downgrade.

Chrome has X25519 only from version 133 and Ed25519 from 137, and older WebViews are common on phones and Android emulators. Where one is missing, `packages/crypto/src/old-browsers.ts` runs the same algorithm in JavaScript with `@noble/curves` or `@hpke/dhkem-x25519`. The test vectors and group tests run both ways.

## Trade-offs

- **`ts-mls` has not been independently audited.** Neither has Whispr. This is the biggest open risk in the project.
- **It is not post-quantum.** `ts-mls` offers X-Wing suites, but they use private code points with no official vectors, so they were not chosen.
- **JavaScript cannot guarantee constant-time execution or memory erasure.** Consumed keys are zeroed on a best-effort basis.
- **Interoperability:** the wire format is standard MLS. The message payload inside it is Whispr's own JSON schema.

## What MLS does not do

MLS assumes an _authentication service_ that says which key belongs to whom. Whispr's server hands out device keys, so a malicious server could hand out a wrong one. Clients remember every device key they have seen, show a notice when one appears, and let people compare a safety number out of band. See [THREAT_MODEL.md](../../THREAT_MODEL.md).
