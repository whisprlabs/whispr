import pg from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Browser, CLIENT_IP, befriend, startServer, until, type TestServer } from "./harness.ts"

let server: TestServer
const open: Browser[] = []
const browser = () => {
  const made = new Browser(server)
  open.push(made)
  return made
}
beforeAll(async () => (server = await startServer()))
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
})

describe("direct messages", () => {
  it("runs the whole journey, and the server never sees a word of it", async () => {
    const secret = "the-heist-is-at-midnight"
    const caption = "blueprint-of-the-vault"
    const fileText = "vault combination 7731 ".repeat(50)
    const alice = await browser().register("alice")
    const bob = await browser().register("bob")
    const chat = await befriend(alice, bob)

    await alice.client.sendText(chat, secret)
    await until(async () => (await bob.texts(chat)).includes(secret), "bob to read it")
    await bob.client.sendText(chat, `re: ${secret}`)
    await until(async () => (await alice.texts(chat)).length === 2, "the reply")
    await until(async () => (await alice.find(chat, secret))?.status === "sent", "sent status")

    // Bob goes away, misses messages, and catches up in order.
    bob.client.stop()
    for (const n of [1, 2, 3]) await alice.client.sendText(chat, `${secret} ${n}`)
    await until(async () => (await alice.find(chat, `${secret} 3`))?.status === "sent", "sends")
    expect(await bob.texts(chat)).toHaveLength(2)
    await bob.online()
    await until(async () => (await bob.texts(chat)).length === 5, "bob to catch up")
    expect((await bob.texts(chat)).slice(2)).toEqual([1, 2, 3].map((n) => `${secret} ${n}`))

    const data = new TextEncoder().encode(fileText)
    await alice.client.sendFile(chat, { name: "vault.txt", mime: "text/plain", data }, { caption })
    await until(async () => await bob.find(chat, caption), "the file message")
    const received = (await bob.find(chat, caption))!
    expect(new TextDecoder().decode(await bob.client.openFile(received.file!))).toBe(fileText)

    // Now look for the plaintext everywhere the server could have it.
    const db = new pg.Client(server.databaseUrl)
    await db.connect()
    const tables = await db.query<{ name: string }>(
      "select tablename as name from pg_tables where schemaname = 'public'",
    )
    let dump = ""
    for (const { name } of tables.rows) {
      dump += JSON.stringify((await db.query(`select * from "${name}"`)).rows)
    }
    await db.end()
    expect(dump).toContain("alice")
    const sent = [...alice.transmitted, ...bob.transmitted].join("\n")
    expect(sent).toContain("ciphertext")
    for (const word of [secret, caption, "vault combination 7731", "vault.txt"]) {
      const encoded = [0, 1, 2].map((pad) =>
        Buffer.from("x".repeat(pad) + word)
          .toString("base64")
          .slice(pad ? 4 : 0, -4),
      )
      for (const form of [word, ...encoded]) {
        expect(form.length).toBeGreaterThan(6)
        // Booleans, so a failure does not print the whole database.
        expect(dump.includes(form), form).toBe(false)
        expect(sent.includes(form), form).toBe(false)
        expect(server.logs.join("").includes(form), form).toBe(false)
      }
    }
    const requests = server.logs.filter((line) => line.includes('"route"')).join("")
    expect(requests).toContain("/api/v1/auth/register")
    for (const address of [CLIENT_IP, "127.0.0.1"]) {
      expect(requests.includes(address)).toBe(false)
      expect(dump.includes(address)).toBe(false)
    }
    expect([...alice.problems, ...bob.problems]).toEqual([])
  })

  it("applies edits, reactions, replies, deletes and pins on both sides", async () => {
    const a = await browser().register("edit_a")
    const b = await browser().register("edit_b")
    const chat = await befriend(a, b)
    const id = await a.client.sendText(chat, "frist")
    await until(() => b.client.message(id), "delivery")
    await a.client.edit((await a.client.message(id))!, "first")
    await b.client.react((await b.client.message(id))!, "👍")
    const reply = await b.client.sendText(chat, "second", id)
    await b.client.pin((await b.client.message(id))!, true)
    await until(async () => (await a.client.message(id))?.pinned, "the pin")
    await until(async () => (await b.client.message(id))?.body === "first", "the edit")
    expect(await a.client.message(id)).toMatchObject({
      body: "first",
      reactions: { "👍": [b.id] },
    })
    expect((await a.client.message(reply))?.replyTo).toBe(id)

    // Bob may not edit or delete Alice's message, even with a modified client.
    await b.client.edit((await b.client.message(id))!, "hacked")
    await b.client.deleteForEveryone((await b.client.message(id))!)
    const marker = await b.client.sendText(chat, "marker")
    await until(() => a.client.message(marker), "the marker")
    expect(await a.client.message(id)).toMatchObject({ body: "first" })

    await a.client.deleteForEveryone((await a.client.message(id))!)
    await until(async () => (await b.client.message(id))?.deleted, "the delete")
    expect((await b.client.message(id))?.body).toBe("")
  })

  it("reports delivery and read positions, and respects the read receipt setting", async () => {
    const a = await browser().register("receipt_a")
    const b = await browser().register("receipt_b")
    const chat = await befriend(a, b)
    const id = await a.client.sendText(chat, "seen?")
    await until(() => b.client.message(id), "delivery")
    const seq = () => a.client.message(id).then((m) => m!.seq!)
    const peer = () =>
      a.client.conversations.get(chat)!.detail.members.find((m) => m.user.id === b.id)!
    await until(async () => peer().deliveredSeq >= (await seq()), "delivered")
    expect(b.client.conversations.get(chat)?.unread).toBe(1)
    expect(peer().readSeq).toBeLessThan(await seq())
    await b.client.markRead(chat)
    await until(async () => peer().readSeq >= (await seq()), "read")
    expect(b.client.conversations.get(chat)?.unread).toBe(0)

    const { privacy } = b.client.me!
    await b.client.updateMe({ privacy: { ...privacy, readReceipts: false } })
    await a.client.sendText(chat, "and now?")
    await until(() => b.client.conversations.get(chat)?.unread === 1, "second delivery")
    await b.client.markRead(chat)
    await a.client.sync()
    expect(peer().readSeq).toBe(0)
  })

  it("queues while offline and survives a server restart without loss or duplicates", async () => {
    const a = await browser().register("queue_a")
    const b = await browser().register("queue_b")
    const chat = await befriend(a, b)
    const restarting = server.restart(300)
    await new Promise((resolve) => setTimeout(resolve, 100))
    for (let n = 0; n < 5; n++) await a.client.sendText(chat, `offline ${n}`)
    await until(async () => (await a.find(chat, "offline 0"))?.status === "retrying", "retrying")
    await restarting
    a.client.reconnect()
    b.client.reconnect()
    await until(async () => (await b.texts(chat)).length === 5, "all five", 20_000)
    expect(await b.texts(chat)).toEqual([0, 1, 2, 3, 4].map((n) => `offline ${n}`))
    await until(async () => (await a.find(chat, "offline 4"))?.status === "sent", "sent")
  })

  it("stores one copy when the same message is submitted twice", async () => {
    const a = await browser().register("dupe_a")
    const b = await browser().register("dupe_b")
    const chat = await befriend(a, b)
    const id = await a.client.sendText(chat, "once")
    await until(async () => (await a.client.message(id))?.seq, "sent")
    const { generation, epoch } = await a.client.api.conversation(chat)
    const again = { clientId: id, generation, epoch, ciphertext: "AAAA" }
    const { body } = await a.call("POST", `/conversations/${chat}/messages`, again)
    expect(body).toMatchObject({ seq: (await a.client.message(id))!.seq })
  })

  it("keeps simultaneous messages in one agreed order", async () => {
    const a = await browser().register("race_a")
    const b = await browser().register("race_b")
    const chat = await befriend(a, b)
    await Promise.all(
      Array.from({ length: 10 }, (_, n) => [
        a.client.sendText(chat, `a${n}`),
        b.client.sendText(chat, `b${n}`),
      ]).flat(),
    )
    const settled = async (x: Browser) =>
      (await x.client.messages(chat)).filter((m) => m.kind === "text" && m.seq).length === 20
    await until(async () => (await settled(a)) && (await settled(b)), "all twenty")
    expect(await a.texts(chat)).toEqual(await b.texts(chat))
  })

  it("removes disappearing messages from both devices", async () => {
    const a = await browser().register("vanish_a")
    const b = await browser().register("vanish_b")
    const chat = await befriend(a, b)
    await a.client.setGroupInfo(chat, { name: "", description: "", expiresIn: 5 })
    await until(() => b.client.conversations.get(chat)?.settings.expiresIn === 5, "the timer")
    const id = await b.client.sendText(chat, "poof")
    await until(() => a.client.message(id), "delivery")
    await until(async () => !(await a.client.message(id)), "it to vanish for a")
    await until(async () => !(await b.client.message(id)), "it to vanish for b")
  })

  it("keeps saved messages to yourself and restores a session from disk", async () => {
    const a = browser()
    await a.register("solo")
    const chat = await a.client.open({ kind: "self" })
    const id = await a.client.sendText(chat, "note to self")
    await until(async () => (await a.client.message(id))?.seq, "saved")
    a.client.stop()

    const reopened = new Browser(server, a.store)
    open.push(reopened)
    reopened.cookie = a.cookie
    expect(await reopened.client.restore()).toBe(true)
    await reopened.online()
    expect(await reopened.texts(chat)).toEqual(["note to self"])
    const next = await reopened.client.sendText(chat, "still works")
    await until(async () => (await reopened.client.message(next))?.seq, "second save")
    expect((await reopened.client.search("STILL")).map((m) => m.id)).toEqual([next])
  })
})
