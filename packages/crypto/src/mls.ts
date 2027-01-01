/**
 * The only file that talks to the MLS library. Everything above it deals in device ids, opaque
 * states and base64 strings, so the protocol implementation can be reviewed or replaced here.
 */
import {
  base64ToBytes,
  bytesToBase64,
  clientStateDecoder,
  clientStateEncoder,
  createApplicationMessage,
  createCommit,
  createGroup,
  decode,
  defaultCredentialTypes,
  defaultKeyPackageEqualityConfig,
  defaultLifetimeConfig,
  defaultProposalTypes,
  encode,
  generateKeyPackageWithKey,
  generateSignatureKeyPair,
  getCiphersuiteImpl,
  getLeafNodeAt,
  isDefaultCredential,
  joinGroup,
  keyPackageDecoder,
  keyPackageEncoder,
  makeKeyPackageRef,
  mlsMessageDecoder,
  mlsMessageEncoder,
  nodeTypes,
  privateKeyPackageDecoder,
  privateKeyPackageEncoder,
  processKeyPackage,
  processMessage,
  wireformats,
  zeroOutUint8Array,
  type CiphersuiteImpl,
  type ClientState,
  type Credential,
  type MlsContext,
  type Proposal,
} from "ts-mls"
import { fillGaps } from "./old-browsers.ts"

/** Mandatory-to-implement suite from RFC 9420. Fixed on purpose: no negotiation, no downgrade. */
export const CIPHERSUITE = "MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519"
const KEY_PACKAGE_DAYS = 90
const DAY = 86_400

export type GroupState = ClientState

export interface DeviceIdentity {
  deviceId: string
  publicKey: Uint8Array
  privateKey: Uint8Array
}
export interface StoredKeyPackage {
  /** RFC 9420 KeyPackageRef, which is how a Welcome names the package it was built for. */
  ref: string
  publicPackage: string
  privatePackage: Uint8Array
}
export interface PreparedCommit {
  commit: string
  welcome: string | null
  /** Adopt once the server accepts the commit. */
  next: GroupState
  /** Adopt before sending, so a rejected commit never reuses a key. */
  onReject: GroupState
}
/** Returns the signing key the client trusts for a device, or undefined when it is unknown. */
export type KeyDirectory = (deviceId: string) => Promise<string | undefined>

const text = new TextEncoder()
const fromUtf8 = new TextDecoder("utf-8", { fatal: true })

let suite: Promise<CiphersuiteImpl> | undefined
export const cipherSuite = () => (suite ??= getCiphersuiteImpl(CIPHERSUITE).then(fillGaps))

export class CryptoError extends Error {
  override name = "CryptoError"
}

const credentialFor = (deviceId: string): Credential => ({
  credentialType: defaultCredentialTypes.basic,
  identity: text.encode(deviceId),
})

function deviceOf(credential: Credential): string {
  if (
    !isDefaultCredential(credential) ||
    credential.credentialType !== defaultCredentialTypes.basic
  ) {
    throw new CryptoError("Unexpected credential type")
  }
  return fromUtf8.decode(credential.identity)
}

export async function createIdentity(deviceId: string): Promise<DeviceIdentity> {
  const pair = await generateSignatureKeyPair(await cipherSuite())
  return { deviceId, publicKey: pair.publicKey, privateKey: pair.signKey }
}

export async function createKeyPackage(identity: DeviceIdentity): Promise<StoredKeyPackage> {
  const impl = await cipherSuite()
  const now = Math.floor(Date.now() / 1000)
  const { publicPackage, privatePackage } = await generateKeyPackageWithKey({
    credential: credentialFor(identity.deviceId),
    signatureKeyPair: { publicKey: identity.publicKey, signKey: identity.privateKey },
    // An hour of slack for devices whose clocks run slightly behind.
    lifetime: { notBefore: BigInt(now - 3600), notAfter: BigInt(now + KEY_PACKAGE_DAYS * DAY) },
    cipherSuite: impl,
  })
  return {
    ref: bytesToBase64(await makeKeyPackageRef(publicPackage, impl.hash)),
    publicPackage: bytesToBase64(encode(keyPackageEncoder, publicPackage)),
    privatePackage: encode(privateKeyPackageEncoder, privatePackage),
  }
}

export const encodeState = (state: GroupState) => encode(clientStateEncoder, state)
export function decodeState(bytes: Uint8Array): GroupState {
  const state = decode(clientStateDecoder, bytes)
  if (!state) throw new CryptoError("Stored group state is unreadable")
  return state
}

const groupId = (conversationId: string, generation: number) => `${conversationId}:${generation}`

export const epochOf = (state: GroupState) => Number(state.groupContext.epoch)
export const isGroup = (state: GroupState, conversationId: string, generation: number) =>
  fromUtf8.decode(state.groupContext.groupId) === groupId(conversationId, generation)

/** Devices currently holding keys for the group, read from the MLS tree and not from the server. */
export function groupDevices(state: GroupState): Map<string, { leaf: number; key: string }> {
  const devices = new Map<string, { leaf: number; key: string }>()
  state.ratchetTree.forEach((node, index) => {
    if (node?.nodeType !== nodeTypes.leaf) return
    devices.set(deviceOf(node.leaf.credential), {
      leaf: index / 2,
      key: bytesToBase64(node.leaf.signaturePublicKey),
    })
  })
  return devices
}

function decodeMessage(data: string) {
  const message = decode(mlsMessageDecoder, base64ToBytes(data))
  if (!message) throw new CryptoError("Malformed MLS message")
  return message
}

export class Mls {
  readonly #directory: KeyDirectory

  constructor(directory: KeyDirectory) {
    this.#directory = directory
  }

  async #context(): Promise<MlsContext> {
    return {
      cipherSuite: await cipherSuite(),
      authService: {
        batchSize: 1,
        validateCredentialBatch: async (batches) => {
          for (const { credential, signaturePublicKey } of batches.flat()) {
            const deviceId = deviceOf(credential)
            const trusted = await this.#directory(deviceId)
            if (trusted !== bytesToBase64(signaturePublicKey)) {
              return { kind: "error", error: `Untrusted key for device ${deviceId}` }
            }
          }
          return { kind: "ok" }
        },
      },
      clientConfig: {
        // The server orders everything and rejects stale epochs, so old epoch keys are never needed.
        keyRetentionConfig: {
          retainKeysForEpochs: 0,
          retainKeysForGenerations: 10,
          maximumForwardRatchetSteps: 1000,
        },
        lifetimeConfig: defaultLifetimeConfig,
        keyPackageEqualityConfig: defaultKeyPackageEqualityConfig,
        paddingConfig: { kind: "padUntilLength", padUntilLength: 512 },
      },
    }
  }

  async found(
    identity: DeviceIdentity,
    conversationId: string,
    generation: number,
  ): Promise<GroupState> {
    const own = await createKeyPackage(identity)
    return createGroup({
      context: await this.#context(),
      groupId: text.encode(groupId(conversationId, generation)),
      keyPackage: decode(keyPackageDecoder, base64ToBytes(own.publicPackage))!,
      privateKeyPackage: decode(privateKeyPackageDecoder, own.privatePackage)!,
    })
  }

  /** Builds one commit that removes and adds devices. An empty change still rotates our keys. */
  async prepareCommit(
    state: GroupState,
    change: { add: { deviceId: string; keyPackage: string }[]; remove: string[] },
  ): Promise<PreparedCommit> {
    const context = await this.#context()
    const present = groupDevices(state)
    const proposals: Proposal[] = change.remove.map((deviceId) => {
      const device = present.get(deviceId)
      if (!device) throw new CryptoError("Cannot remove a device that is not in the group")
      return { proposalType: defaultProposalTypes.remove, remove: { removed: device.leaf } }
    })
    for (const { deviceId, keyPackage } of change.add) {
      const decoded = decode(keyPackageDecoder, base64ToBytes(keyPackage))
      if (!decoded) throw new CryptoError("Malformed key package")
      if (deviceOf(decoded.leafNode.credential) !== deviceId) {
        throw new CryptoError("Key package belongs to a different device")
      }
      proposals.push(await processKeyPackage({ context, state, keyPackage: decoded }))
    }
    const result = await createCommit({
      context,
      state,
      extraProposals: proposals,
      ratchetTreeExtension: true,
    })
    return {
      commit: bytesToBase64(encode(mlsMessageEncoder, result.commit)),
      welcome: result.welcome ? bytesToBase64(encode(mlsMessageEncoder, result.welcome)) : null,
      next: result.newState,
      onReject: result.newStateOnReject,
    }
  }

  /** Which of our key packages a Welcome was built for, if any. */
  welcomeRefs(welcome: string): string[] {
    const message = decodeMessage(welcome)
    if (message.wireformat !== wireformats.mls_welcome) throw new CryptoError("Not a Welcome")
    return message.welcome.secrets.map((secret) => bytesToBase64(secret.newMember))
  }

  async join(
    welcome: string,
    own: StoredKeyPackage,
    conversationId: string,
    generation: number,
  ): Promise<GroupState> {
    const message = decodeMessage(welcome)
    if (message.wireformat !== wireformats.mls_welcome) throw new CryptoError("Not a Welcome")
    const state = await joinGroup({
      context: await this.#context(),
      welcome: message.welcome,
      keyPackage: decode(keyPackageDecoder, base64ToBytes(own.publicPackage))!,
      privateKeys: decode(privateKeyPackageDecoder, own.privatePackage)!,
    })
    if (!isGroup(state, conversationId, generation)) {
      throw new CryptoError("Welcome is for a different conversation")
    }
    return state
  }

  /** `messageId` is authenticated alongside the ciphertext, so the server cannot relabel it. */
  async encrypt(state: GroupState, plaintext: string, messageId: string) {
    const result = await createApplicationMessage({
      context: await this.#context(),
      state,
      message: text.encode(plaintext),
      authenticatedData: text.encode(messageId),
    })
    result.consumed.forEach(zeroOutUint8Array)
    return {
      state: result.newState,
      ciphertext: bytesToBase64(encode(mlsMessageEncoder, result.message)),
    }
  }

  async receive(
    state: GroupState,
    data: string,
    messageId: string,
  ): Promise<
    | { kind: "message"; state: GroupState; plaintext: string; senderDeviceId: string }
    | { kind: "commit"; state: GroupState; senderDeviceId: string | undefined }
  > {
    const message = decodeMessage(data)
    // Handshakes travel encrypted too. A public message here would be a downgrade.
    if (message.wireformat !== wireformats.mls_private_message) {
      throw new CryptoError("Expected an encrypted MLS message")
    }
    if (message.privateMessage.epoch !== state.groupContext.epoch) {
      throw new CryptoError("Message is from a different epoch")
    }
    const result = await processMessage({ context: await this.#context(), state, message })
    const sender =
      result.senderLeafIndex === undefined
        ? undefined
        : deviceOf(getLeafNodeAt(state, result.senderLeafIndex).credential)
    if (result.kind === "newState") {
      return { kind: "commit", state: result.newState, senderDeviceId: sender }
    }
    if (fromUtf8.decode(result.aad) !== messageId) {
      throw new CryptoError("Message id was altered in transit")
    }
    const plaintext = fromUtf8.decode(result.message)
    result.consumed.forEach(zeroOutUint8Array)
    return {
      kind: "message",
      state: result.newState,
      plaintext,
      senderDeviceId: sender!,
    }
  }
}
