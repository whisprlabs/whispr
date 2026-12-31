import { beforeEach, describe, expect, it } from "vitest"
import {
  Mls,
  bytesToBase64,
  createIdentity,
  createKeyPackage,
  decodeState,
  decryptFile,
  encodeState,
  encryptFile,
  epochOf,
  groupDevices,
  openBackup,
  safetyNumber,
  sealBackup,
  type DeviceIdentity,
  type GroupState,
} from "../src/index.ts"

const CONVERSATION = "conversation-1"
let keys: Map<string, string>
let mls: Mls

async function device(id: string) {
  const identity = await createIdentity(id)
  keys.set(id, bytesToBase64(identity.publicKey))
  return identity
}
async function add(state: GroupState, identity: DeviceIdentity, remove: string[] = []) {
  const kp = await createKeyPackage(identity)
  const change = { add: [{ deviceId: identity.deviceId, keyPackage: kp.publicPackage }], remove }
  const prepared = await mls.prepareCommit(state, change)
  expect(mls.welcomeRefs(prepared.welcome!)).toContain(kp.ref)
  return { prepared, joined: await mls.join(prepared.welcome!, kp, CONVERSATION, 0) }
}

let alice: DeviceIdentity
let a: GroupState
let b: GroupState

beforeEach(async () => {
  keys = new Map()
  mls = new Mls((id) => Promise.resolve(keys.get(id)))
  alice = await device("alice")
  const founded = await mls.found(alice, CONVERSATION, 0)
  const { prepared, joined } = await add(founded, await device("bob"))
  a = prepared.next
  b = joined
})

describe("mls groups", () => {
  it("delivers messages both ways and survives being saved to disk", async () => {
    const sent = await mls.encrypt(a, "hi bob", "m1")
    expect(sent.ciphertext).not.toContain(Buffer.from("hi bob").toString("base64"))
    b = decodeState(encodeState(b))
    const got = await mls.receive(b, sent.ciphertext, "m1")
    expect(got).toMatchObject({ kind: "message", plaintext: "hi bob", senderDeviceId: "alice" })
    const reply = await mls.encrypt(got.state, "hi alice", "m2")
    const back = await mls.receive(sent.state, reply.ciphertext, "m2")
    expect(back).toMatchObject({ plaintext: "hi alice", senderDeviceId: "bob" })
  })

  it("rejects a replayed message", async () => {
    const sent = await mls.encrypt(a, "once", "m1")
    const got = await mls.receive(b, sent.ciphertext, "m1")
    await expect(mls.receive(got.state, sent.ciphertext, "m1")).rejects.toThrow()
  })

  it("rejects tampering and relabelled message ids", async () => {
    const sent = await mls.encrypt(a, "exact", "m1")
    const bytes = Buffer.from(sent.ciphertext, "base64")
    bytes[bytes.length - 1]! ^= 1
    await expect(mls.receive(b, bytes.toString("base64"), "m1")).rejects.toThrow()
    await expect(mls.receive(b, sent.ciphertext, "m2")).rejects.toThrow("altered")
  })

  it("locks a removed device out of later messages", async () => {
    const { prepared, joined: c } = await add(a, await device("carol"))
    const bob = await mls.receive(b, prepared.commit, "c1")
    expect(bob.kind).toBe("commit")
    const removal = await mls.prepareCommit(prepared.next, { add: [], remove: ["bob"] })
    const carol = await mls.receive(c, removal.commit, "c2")
    const secret = await mls.encrypt(removal.next, "bob is gone", "m1")
    expect(await mls.receive(carol.state, secret.ciphertext, "m1")).toMatchObject({
      plaintext: "bob is gone",
    })
    await expect(mls.receive(bob.state, secret.ciphertext, "m1")).rejects.toThrow()
    expect([...groupDevices(removal.next).keys()].sort()).toEqual(["alice", "carol"])
  })

  it("keeps earlier messages from a device added later", async () => {
    const before = await mls.encrypt(a, "before carol", "m1")
    const { joined } = await add(before.state, await device("carol"))
    await expect(mls.receive(joined, before.ciphertext, "m1")).rejects.toThrow()
  })

  it("re-adds a device that lost its state, in a single commit", async () => {
    const bob = await createIdentity("bob")
    keys.set("bob", bytesToBase64(bob.publicKey))
    const { prepared, joined } = await add(a, bob, ["bob"])
    const sent = await mls.encrypt(prepared.next, "welcome back", "m1")
    expect(await mls.receive(joined, sent.ciphertext, "m1")).toMatchObject({
      plaintext: "welcome back",
    })
  })

  it("refuses a substituted key, both when adding and when joining", async () => {
    const mallory = await createIdentity("carol")
    keys.set("carol", bytesToBase64((await createIdentity("carol")).publicKey))
    await expect(add(a, mallory)).rejects.toThrow()
    keys.set("alice", "c29tZXRoaW5nIGVsc2U=")
    await expect(add(a, await device("dave"))).rejects.toThrow()
  })

  it("keeps working from the rejected state after losing a commit race", async () => {
    const mine = await mls.prepareCommit(a, { add: [], remove: [] })
    const theirs = await mls.prepareCommit(b, { add: [], remove: [] })
    const caughtUp = await mls.receive(mine.onReject, theirs.commit, "c1")
    expect(epochOf(caughtUp.state)).toBe(epochOf(theirs.next))
    const sent = await mls.encrypt(caughtUp.state, "still here", "m1")
    expect(await mls.receive(theirs.next, sent.ciphertext, "m1")).toMatchObject({
      plaintext: "still here",
    })
  })
})

describe("files, backups and safety numbers", () => {
  it("round-trips a file and rejects a modified one", async () => {
    const plain = crypto.getRandomValues(new Uint8Array(5000))
    const { data, key, iv } = await encryptFile(plain)
    expect(await decryptFile(data, key, iv)).toEqual(plain)
    data[10]! ^= 1
    await expect(decryptFile(data, key, iv)).rejects.toThrow()
  })

  it("opens a backup only with its own key", async () => {
    const one = await sealBackup('{"hello":1}')
    const two = await sealBackup("{}")
    expect(one.file).not.toContain("hello")
    expect(await openBackup(one.file, one.key)).toBe('{"hello":1}')
    await expect(openBackup(one.file, two.key)).rejects.toThrow()
  })

  it("gives both people the same number, and a new one when a key changes", async () => {
    const x = { userId: "u1", deviceId: "d1", key: "k1" }
    const y = { userId: "u2", deviceId: "d2", key: "k2" }
    const number = await safetyNumber([x, y])
    expect(number).toHaveLength(12)
    expect(number.every((group) => /^\d{5}$/.test(group))).toBe(true)
    expect(await safetyNumber([y, x])).toEqual(number)
    expect(await safetyNumber([x, { ...y, key: "k3" }])).not.toEqual(number)
  })
})
