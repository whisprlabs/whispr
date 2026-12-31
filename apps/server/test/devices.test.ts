import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Browser, PASSWORD, befriend, startServer, until, type TestServer } from "./harness.ts"

let server: TestServer
const open: Browser[] = []
const browser = (store?: Browser["store"]) => {
  const made = new Browser(server, store)
  open.push(made)
  return made
}
beforeAll(async () => (server = await startServer()))
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
})
const arrives = (at: Browser, id: string) =>
  until(() => at.client.message(id), `message on ${at.client.me?.username}`)

/** A stopped client can still finish one save, which would bring the group back. */
const loseGroup = (person: Browser, chat: string) =>
  until(async () => {
    await person.store.write({ delete: [`group:${chat}`] })
    await new Promise((resolve) => setTimeout(resolve, 150))
    return (await person.store.get(`group:${chat}`)) === undefined
  }, "the group to stay lost")

describe("several devices", () => {
  it("gives a new device nothing until it is approved, then everything after that", async () => {
    const phone = await browser().register("multi")
    const friend = await browser().register("multi_friend")
    const chat = await befriend(phone, friend)
    const early = await friend.client.sendText(chat, "before the laptop")
    await arrives(phone, early)

    const laptop = await browser().login("multi")
    expect(laptop.client.me?.deviceApproved).toBe(false)
    expect((await laptop.call("GET", "/conversations")).status).toBe(403)
    expect((await laptop.call("GET", `/conversations/${chat}/messages?after=0`)).status).toBe(403)
    expect(
      await laptop.call("POST", `/devices/${laptop.client.me!.deviceId}/approve`),
    ).toMatchObject({ status: 403 })

    await phone.client.api.approveDevice(laptop.client.me!.deviceId)
    await until(() => laptop.client.conversations.get(chat)?.ready, "the laptop to get keys")
    const later = await friend.client.sendText(chat, "hello laptop")
    await Promise.all([arrives(laptop, later), arrives(phone, later)])
    expect(await laptop.client.message(early)).toBeUndefined()

    // A message sent from one of my devices shows up on the other as mine.
    const own = await laptop.client.sendText(chat, "from the laptop")
    await Promise.all([arrives(phone, own), arrives(friend, own)])
    expect((await phone.client.message(own))?.senderId).toBe(phone.id)
    expect((await friend.client.message(own))?.senderId).toBe(phone.id)
    await until(
      async () => (await friend.notices(chat)).some((n) => n.type === "keys-changed"),
      "the key change notice",
    )
  })

  it("cuts a revoked device off and tells it to forget everything", async () => {
    const phone = await browser().register("revoker")
    const friend = await browser().register("revoker_friend")
    const chat = await befriend(phone, friend)
    const laptop = await browser().login("revoker")
    await phone.client.api.approveDevice(laptop.client.me!.deviceId)
    await until(() => laptop.client.conversations.get(chat)?.ready, "the laptop to join")
    const { epoch } = await phone.client.api.conversation(chat)

    let signedOut = false
    laptop.client.on("signed-out", () => (signedOut = true))
    await phone.client.api.revokeDevice(laptop.client.me!.deviceId)
    await until(() => signedOut, "the laptop to be signed out")
    expect(await laptop.store.keys("")).toEqual([])
    expect((await laptop.call("GET", "/me")).status).toBe(401)

    const after = await friend.client.sendText(chat, "laptop can't read this")
    await arrives(phone, after)
    // The keys moved on before that message went out.
    expect((await phone.client.api.conversation(chat)).epoch).toBeGreaterThan(epoch)
  })

  it("recovers the account with a code, without recovering old messages", async () => {
    const lost = browser()
    const { recoveryCodes } = await lost.client.register(
      { username: "lost", displayName: "Lost", password: PASSWORD },
      "Old phone",
    )
    await lost.online()
    const friend = await browser().register("lost_friend")
    const chat = await befriend(lost, friend)
    const old = await friend.client.sendText(chat, "old secret")
    await arrives(lost, old)

    const fresh = browser()
    const form = { username: "lost", newPassword: "another long password" }
    await expect(
      fresh.client.recover({ ...form, code: "AAAA-BBBB-CCCC-DDDD" }, "New phone"),
    ).rejects.toThrow("don't match")
    await fresh.client.recover({ ...form, code: recoveryCodes![0]!.toLowerCase() }, "New phone")
    await fresh.online()
    expect(fresh.client.me?.deviceApproved).toBe(true)
    expect(fresh.client.me?.recoveryCodesLeft).toBe(7)
    await until(() => fresh.client.conversations.get(chat)?.ready, "the friend to re-add us")
    const next = await friend.client.sendText(chat, "welcome back")
    await arrives(fresh, next)
    expect(await fresh.texts(chat)).toEqual(["welcome back"])
    expect((await lost.call("GET", "/me")).status).toBe(401)
    await expect(
      browser().client.recover({ ...form, code: recoveryCodes![0]! }, "Again"),
    ).rejects.toThrow("don't match")
  })

  it("rejoins by itself after losing its group state", async () => {
    const a = await browser().register("amnesia")
    const b = await browser().register("amnesia_friend")
    const chat = await befriend(a, b)
    a.client.stop()
    await loseGroup(a, chat)
    const reopened = browser(a.store)
    reopened.cookie = a.cookie
    await reopened.client.restore()
    await reopened.online()
    await until(() => reopened.client.conversations.get(chat)?.ready, "the rejoin")
    const id = await b.client.sendText(chat, "remember me?")
    await arrives(reopened, id)
    const reply = await reopened.client.sendText(chat, "yes")
    await arrives(b, reply)
  })

  it("sends what was written while waiting to be let back in", async () => {
    const a = await browser().register("patient")
    const b = await browser().register("sleeper")
    const chat = await befriend(a, b)
    b.client.stop()
    a.client.stop()
    await loseGroup(a, chat)
    const reopened = browser(a.store)
    reopened.cookie = a.cookie
    await reopened.client.restore()
    await reopened.online()
    const id = await reopened.client.sendText(chat, "anyone there?")
    await until(
      async () => (await reopened.client.message(id))?.status === "retrying",
      "it to wait for keys",
    )
    await b.online()
    await arrives(b, id)
  })

  it("does nothing more once it is stopped", async () => {
    const a = await browser().register("stopped")
    const b = await browser().register("stopper")
    const chat = await befriend(a, b)
    // Makes every device check the group after a random pause.
    await b.client.api.rejoin(chat)
    await new Promise((resolve) => setTimeout(resolve, 100))
    a.client.stop()
    const before = a.transmitted.length
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(a.transmitted.slice(before)).toEqual([])
  })

  it("starts a fresh group when every device of both people is gone", async () => {
    const a = await browser().register("phoenix_a")
    const b = await browser().register("phoenix_b")
    const chat = await befriend(a, b)
    await a.client.logout()
    await b.client.logout()
    const a2 = await browser().login("phoenix_a")
    const b2 = await browser().login("phoenix_b")
    await until(
      () => a2.client.conversations.get(chat)?.ready && b2.client.conversations.get(chat)?.ready,
      "both to hold the new group",
    )
    const id = await a2.client.sendText(chat, "from the ashes")
    await arrives(b2, id)
  })

  it("agrees on a safety number, and clears verification when keys change", async () => {
    const a = await browser().register("safe_a")
    const b = await browser().register("safe_b")
    const chat = await befriend(a, b)
    await Promise.all([a.client.sync(), b.client.sync()])
    const number = await a.client.safetyNumber(chat)
    expect(await b.client.safetyNumber(chat)).toEqual(number)
    await a.client.setVerified(b.id, true)
    const second = await browser().login("safe_b")
    await b.client.api.approveDevice(second.client.me!.deviceId)
    await until(() => !a.client.isVerified(b.id), "verification to clear")
    expect(await a.client.safetyNumber(chat)).not.toEqual(number)
  })

  it("moves history to a new device through an encrypted backup", async () => {
    const a = await browser().register("backup_a")
    const b = await browser().register("backup_b")
    const chat = await befriend(a, b)
    const id = await a.client.sendText(chat, "keep this")
    await until(async () => (await a.client.message(id))?.seq, "sent")
    const { file, key } = await a.client.exportBackup()
    expect(file).not.toContain("keep this")
    const next = await browser().login("backup_a")
    await a.client.api.approveDevice(next.client.me!.deviceId)
    await until(() => next.client.conversations.get(chat)?.ready, "approval")
    await expect(next.client.importBackup(file, "A".repeat(43) + "=")).rejects.toThrow()
    expect(await next.client.importBackup(file, key)).toBeGreaterThan(0)
    expect(await next.texts(chat)).toEqual(["keep this"])
    expect(await next.client.importBackup(file, key)).toBe(0)
  })
})
