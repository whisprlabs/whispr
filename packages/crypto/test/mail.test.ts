import { expect, it } from "vitest"
import {
  bytesToBase64,
  createIdentity,
  createMailKey,
  isMailKeyOf,
  openMail,
  sealMail,
  sealOutsideMail,
} from "../src/index.ts"

const text = (value: string) => new TextEncoder().encode(value)
const device = async () => {
  const identity = await createIdentity(crypto.randomUUID())
  const mail = await createMailKey(identity)
  return {
    identity,
    mail,
    id: identity.deviceId,
    mailKey: mail.publicKey,
    signatureKey: bytesToBase64(identity.publicKey),
  }
}
type Device = Awaited<ReturnType<typeof device>>
const open = (
  to: Device,
  id: string,
  sealed: Awaited<ReturnType<typeof sealMail>>,
  signer: Device | null,
) =>
  openMail(
    to.id,
    to.mail.privateKey,
    id,
    sealed.keys.find((key) => key.deviceId === to.id)!.sealedKey,
    sealed.data,
    signer && signer.signatureKey,
  )

it("opens on every device it was sealed to, and nowhere else", async () => {
  const [alice, phone, laptop, eve] = await Promise.all([device(), device(), device(), device()])
  const id = crypto.randomUUID()
  const sealed = await sealMail(alice.identity, id, text("hello"), [phone, laptop])
  for (const to of [phone, laptop]) expect(await open(to, id, sealed, alice)).toEqual(text("hello"))
  const stolen = { ...sealed, keys: [{ ...sealed.keys[0]!, deviceId: eve.id }] }
  await expect(open(eve, id, stolen, alice)).rejects.toThrow()
})

it("refuses mail that was altered, relabelled or signed by someone else", async () => {
  const [alice, bob, eve] = await Promise.all([device(), device(), device()])
  const id = crypto.randomUUID()
  const sealed = await sealMail(alice.identity, id, text("hello"), [bob])
  await expect(open(bob, id, sealed, eve)).rejects.toThrow("not signed")
  await expect(open(bob, crypto.randomUUID(), sealed, alice)).rejects.toThrow()
  const altered = {
    ...sealed,
    data: sealed.data.map((byte, index) => (index === 9 ? ~byte : byte)),
  }
  await expect(open(bob, id, altered, alice)).rejects.toThrow()
})

it("never mistakes outside mail for signed mail, or the other way round", async () => {
  const [alice, bob] = await Promise.all([device(), device()])
  const id = crypto.randomUUID()
  const outside = await sealOutsideMail(id, text("From: a@example.org"), [bob])
  expect(await open(bob, id, outside, null)).toEqual(text("From: a@example.org"))
  await expect(open(bob, id, outside, alice)).rejects.toThrow("not signed")
  const signed = await sealMail(alice.identity, id, text("hello"), [bob])
  await expect(open(bob, id, signed, null)).rejects.toThrow("missing its sender")
})

it("ties a mail key to the device that made it", async () => {
  const [alice, eve] = await Promise.all([device(), device()])
  const check = (id: string, key: string) =>
    isMailKeyOf(id, alice.signatureKey, key, alice.mail.signature)
  expect(await check(alice.id, alice.mailKey)).toBe(true)
  expect(await check(alice.id, eve.mailKey)).toBe(false)
  expect(await check(eve.id, alice.mailKey)).toBe(false)
})
