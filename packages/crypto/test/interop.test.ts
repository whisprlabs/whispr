import { expect, it, vi } from "vitest"
import { forgetCurves } from "./old-browser.ts"

const load = () => {
  vi.resetModules()
  return import("../src/index.ts")
}

it("lets a device on an old browser and one on a current browser talk", async () => {
  const current = await load()
  const alice = await current.createIdentity("alice")

  const restore = forgetCurves()
  const old = await load()
  const bob = await old.createIdentity("bob")
  // Signed here with a key a current browser made, as after moving to an older one.
  const aliceKeys = await old.createKeyPackage(alice)

  const keys = new Map([alice, bob].map((d) => [d.deviceId, current.bytesToBase64(d.publicKey)]))
  const trusted = (id: string) => Promise.resolve(keys.get(id))
  const onOld = new old.Mls(trusted)
  const founded = await onOld.found(bob, "chat", 0)
  const change = { add: [{ deviceId: "alice", keyPackage: aliceKeys.publicPackage }], remove: [] }
  const { welcome, next } = await onOld.prepareCommit(founded, change)
  restore()

  const onCurrent = new current.Mls(trusted)
  const joined = await onCurrent.join(welcome!, aliceKeys, "chat", 0)
  const sent = await onCurrent.encrypt(joined, "hello old phone", "m1")
  // The old phone, after its browser is updated.
  const updated = current.decodeState(old.encodeState(next))
  const got = await onCurrent.receive(updated, sent.ciphertext, "m1")
  expect(got).toMatchObject({ plaintext: "hello old phone", senderDeviceId: "alice" })
  const reply = await onCurrent.encrypt(got.state, "hello", "m2")
  expect(await onCurrent.receive(sent.state, reply.ciphertext, "m2")).toMatchObject({
    plaintext: "hello",
    senderDeviceId: "bob",
  })
})
