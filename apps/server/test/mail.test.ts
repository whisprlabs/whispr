import { randomUUID } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { schema } from "@whispr/database"
import { eq } from "drizzle-orm"
import pg from "pg"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { cleanUp } from "../src/worker.ts"
// @ts-expect-error Plain JavaScript, so that it can be pasted into Cloudflare as it is.
import handler from "../../../infrastructure/mail/worker.js"
import { Browser, befriend, startServer, until, type TestServer } from "./harness.ts"

const worker = handler as { email: (message: object, env: object) => Promise<void> }
const DOMAIN = "mail.test"
const SECRET = "s".repeat(40)
let server: TestServer
const open: Browser[] = []
const browser = () => {
  const made = new Browser(server)
  open.push(made)
  return made
}
beforeAll(async () => (server = await startServer({ MAIL_DOMAIN: DOMAIN, MAIL_SECRET: SECRET })))
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
})

/** Only verified accounts have mail. */
const badge = (b: Browser, verified: boolean) =>
  server.ctx.db.update(schema.users).set({ verified }).where(eq(schema.users.id, b.id))
async function member(name: string) {
  const made = await browser().register(name)
  await badge(made, true)
  return made
}
const user = (b: Browser) => b.client.me!
const mails = (b: Browser) => [...b.client.mail.all.values()].sort((x, y) => x.at - y.at)
const mailed = (b: Browser, subject: string) => mails(b).find((mail) => mail.subject === subject)
const send = async (from: Browser, to: Browser[], subject: string, more = {}) => {
  const id = randomUUID()
  const people = to.map(user)
  await from.client.mail.send({ id, to: people, subject, text: "text", files: [], ...more })
  return id
}
const file = (name: string, text: string) => ({
  name,
  mime: "text/plain",
  data: new TextEncoder().encode(text),
})
const another = async (owner: Browser) => {
  const second = await browser().login(user(owner).username)
  await owner.client.api.approveDevice(user(second).deviceId)
  await until(() => user(second).deviceApproved, "approval")
  await second.client.sync()
  return second
}
/** Everything the server holds, in the database and on disk. */
async function everything() {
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
  for (const name of await readdir(server.blobDir)) {
    dump += (await readFile(join(server.blobDir, name))).toString("latin1")
  }
  return dump + server.logs.join("")
}
const stored = async () => (await server.ctx.db.select().from(schema.mail)).length

const email = (subject: string, more = "", body = "hello from outside") =>
  `From: "Shop" <orders@shop.example>\r\nTo: someone\r\nSubject: ${subject}\r\n${more}\r\n${body}`
const arrive = async (to: string, raw: string, secret = SECRET) =>
  (
    await fetch(`${server.address}/mail/outside`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "x-mail-to": to,
        "content-type": "message/rfc822",
      },
      body: raw,
    })
  ).status

describe("mail between people on Whispr", () => {
  it("arrives with its files, is answered in a thread, and the server learns nothing", async () => {
    const [ann, ben, cat] = await Promise.all(["ann", "ben", "cat"].map((name) => member(name)))
    ben!.client.stop()
    const secret = { subject: "the-plan-for-tuesday", text: "meet-at-the-old-mill" }
    const files = [file("map-of-mill.txt", "left-at-the-oak"), file("empty.txt", "")]
    const id = await send(ann!, [ben!, cat!], secret.subject, { text: secret.text, files })
    await until(() => mailed(cat!, secret.subject), "cat's mail")

    const seen = await everything()
    for (const word of [secret.subject, secret.text, files[0]!.name, "left-at-the-oak"]) {
      for (const form of [word, Buffer.from(word).toString("base64").slice(0, -4)]) {
        expect(seen.includes(form), form).toBe(false)
      }
    }

    await ben!.online()
    const got = mailed(ben!, secret.subject)!
    expect(got).toMatchObject({ text: secret.text, mine: false, read: false, outside: false })
    expect(got.from).toMatchObject({ id: ann!.id, address: "ann" })
    expect(got.to.map((to) => to.id)).toEqual([ben!.id, cat!.id])
    expect(got.files.map((f) => [f.name, f.size])).toEqual([
      ["map-of-mill.txt", 15],
      ["empty.txt", 0],
    ])
    const data = await ben!.client.mail.openFile(got.files[0]!.id)
    expect(new TextDecoder().decode(data)).toBe("left-at-the-oak")
    // Everyone has it, so the server doesn't.
    await until(async () => (await stored()) === 0, "the server to forget it")
    expect(await readdir(server.blobDir)).toEqual([])

    await send(ben!, [ann!, cat!], "Re", { thread: id })
    await until(() => mailed(ann!, "Re") && mailed(cat!, "Re"), "the answer")
    expect(mailed(ann!, "Re")!.thread).toBe(id)
    expect(mailed(cat!, "Re")!.thread).toBe(id)

    // Someone who was never in a thread can't put words into it.
    const dan = await member("dan")
    await send(dan, [ann!], "Me too", { thread: id })
    await until(() => mailed(ann!, "Me too"), "dan's mail")
    expect(mailed(ann!, "Me too")!.thread).not.toBe(id)
  })

  it("keeps my devices in step", async () => {
    const [eva, fay] = await Promise.all(["eva", "fay"].map((name) => member(name)))
    const laptop = await another(eva!)
    await send(eva!, [fay!], "From my phone")
    await until(() => mailed(laptop, "From my phone"), "the sent copy")
    expect(mailed(laptop, "From my phone")).toMatchObject({ mine: true, read: true })

    await send(fay!, [eva!], "For both")
    await until(() => mailed(eva!, "For both") && mailed(laptop, "For both"), "both devices")
    const { id } = mailed(eva!, "For both")!
    await eva!.client.mail.mark([id], "read")
    await until(() => mailed(laptop, "For both")!.read, "read on both")
    await laptop.client.mail.mark([id], "unread")
    await until(() => !mailed(eva!, "For both")!.read, "unread on both")
    await eva!.client.mail.mark([id], "deleted")
    await until(() => !mailed(laptop, "For both"), "deleted on both")
    expect(mailed(fay!, "For both")).toBeDefined()
  })

  it("tells my other devices later about what I did offline", async () => {
    const [cai, deb] = await Promise.all(["cai", "deb"].map((name) => member(name)))
    const laptop = await another(cai!)
    await send(deb!, [cai!], "Read me offline")
    await until(() => mailed(cai!, "Read me offline") && mailed(laptop, "Read me offline"), "both")
    const { api } = cai!.client
    const { mailRoster } = api
    api.mailRoster = () => Promise.reject(new Error("offline"))
    await cai!.client.mail.mark([mailed(cai!, "Read me offline")!.id], "read")
    expect(mailed(cai!, "Read me offline")!.read).toBe(true)
    expect(mailed(laptop, "Read me offline")!.read).toBe(false)
    await cai!.client.mail.sync().catch(() => undefined)
    api.mailRoster = mailRoster
    await cai!.client.sync()
    await until(() => mailed(laptop, "Read me offline")!.read, "the laptop to hear of it")
  })

  it("isn't held up by one mail that can't be fetched", async () => {
    const [flo, gus] = await Promise.all(["flo", "gus"].map((name) => member(name)))
    const { api } = gus!.client
    const { mailBody } = api
    const bad = randomUUID()
    api.mailBody = (id) => (id === bad ? Promise.reject(new Error("broken")) : mailBody(id))
    await send(flo!, [gus!], "Broken", { id: bad })
    await send(flo!, [gus!], "Fine")
    await until(() => mailed(gus!, "Fine"), "the one behind it")
    expect(mailed(gus!, "Broken")).toBeUndefined()
    api.mailBody = mailBody
    await gus!.client.sync()
    expect(mailed(gus!, "Broken")).toBeDefined()
  })

  it("survives a restart, a backup and a move to another device", async () => {
    const [gil, hal] = await Promise.all(["gil", "hal"].map((name) => member(name)))
    await send(hal!, [gil!], "Keep this", { files: [file("a.txt", "abc")] })
    await until(() => mailed(gil!, "Keep this"), "the mail")
    const backup = await gil!.client.exportBackup()
    const laptop = await another(gil!)
    expect(mails(laptop)).toEqual([])
    await until(async () => {
      await gil!.client.sendHistory(user(laptop).deviceId)
      return true
    }, "the other device to be ready")
    await until(() => mailed(laptop, "Keep this"), "the move")
    const [moved] = mailed(laptop, "Keep this")!.files
    await until(async () => (await laptop.client.mail.openFile(moved!.id)).length === 3, "its file")

    gil!.client.stop()
    const again = new Browser(server, gil!.store)
    await again.client.restore()
    expect(mailed(again, "Keep this")).toBeDefined()
    await again.client.mail.mark([mailed(again, "Keep this")!.id], "deleted")
    expect(mailed(again, "Keep this")).toBeUndefined()
    await again.client.importBackup(backup.file, backup.key)
    expect(mailed(again, "Keep this")).toBeDefined()
  })

  it("stays on the server until it is safely stored", async () => {
    const [ida, jon] = await Promise.all(["ida", "jon"].map((name) => member(name)))
    const { store } = jon!
    const write = store.write.bind(store)
    store.write = (change) =>
      Object.keys(change.set ?? {}).some((key) => key.startsWith("mail:"))
        ? Promise.reject(new Error("The disk is full"))
        : write(change)
    await send(ida!, [jon!], "Important")
    await until(() => jon!.problems.includes("The disk is full"), "the failure")
    store.write = write
    await jon!.client.sync()
    expect(mailed(jon!, "Important")?.text).toBe("text")
  })

  it("delivers once when the answer to sending gets lost", async () => {
    const [kim, leo] = await Promise.all(["kim", "leo"].map((name) => member(name)))
    leo!.client.stop()
    const id = await send(kim!, [leo!], "Once")
    await send(kim!, [leo!], "Once", { id })
    await leo!.online()
    expect(mails(leo!).map((mail) => mail.subject)).toEqual(["Once"])
  })
})

describe("who can reach whom", () => {
  it("respects blocks and the setting for messages", async () => {
    const [max, nia] = await Promise.all(["max", "nia"].map((name) => member(name)))
    const refused = "aren't accepting mail"
    await nia!.client.updateMe({ privacy: { messages: "contacts" } })
    await expect(send(max!, [nia!], "Hi")).rejects.toThrow(refused)
    await nia!.client.updateMe({ privacy: { messages: "everyone" } })
    await befriend(max!, nia!)
    await nia!.client.updateMe({ privacy: { messages: "contacts" } })
    await send(max!, [nia!], "Hi again")
    await nia!.client.api.block(max!.id)
    await expect(send(max!, [nia!], "Hi?")).rejects.toThrow(refused)
  })

  it("says so when someone has no key for mail yet", async () => {
    const [oli, pam] = await Promise.all(["oli", "pam"].map((name) => member(name)))
    pam!.client.stop()
    await server.ctx.db
      .update(schema.devices)
      .set({ mailKey: null })
      .where(eq(schema.devices.userId, pam!.id))
    await expect(send(oli!, [pam!], "Hi")).rejects.toThrow("open the newest Whispr")
  })

  it("lets nobody else fetch or remove a mail", async () => {
    const [quy, ray, eve] = await Promise.all(["quy", "ray", "eve"].map((name) => member(name)))
    ray!.client.stop()
    const id = await send(quy!, [ray!], "Private")
    expect((await eve!.call("GET", `/mail/${id}`)).status).toBe(404)
    expect((await eve!.call("DELETE", `/mail/${id}`)).status).toBe(200)
    expect((await eve!.call("GET", "/mail")).body).toEqual([])
    await ray!.online()
    expect(mailed(ray!, "Private")).toBeDefined()
  })

  it("refuses a mail that isn't sealed to exactly the right devices", async () => {
    const [sam, tia] = await Promise.all(["sam", "tia"].map((name) => member(name)))
    const envelope = { id: randomUUID(), to: [tia!.id] }
    const post = (keys: { deviceId: string; sealedKey: string }[]) =>
      sam!.client.api.sendMail({ ...envelope, keys }, new Uint8Array(40))
    const key = { deviceId: user(tia!).deviceId, sealedKey: "AAAA" }
    await expect(post([{ ...key, deviceId: randomUUID() }])).rejects.toThrow("devices changed")
    await expect(post([key, key])).rejects.toThrow("devices changed")
  })

  it("never seals to a key the server made up", async () => {
    const [uma, vic, eve] = await Promise.all(["uma", "vic", "mallory"].map((name) => member(name)))
    const keyOf = async (b: Browser) =>
      (
        await server.ctx.db
          .select()
          .from(schema.devices)
          .where(eq(schema.devices.id, user(b).deviceId))
      )[0]!
    await server.ctx.db
      .update(schema.devices)
      .set({ mailKey: (await keyOf(eve!)).mailKey })
      .where(eq(schema.devices.id, user(vic!).deviceId))
    await expect(send(uma!, [vic!], "Secret")).rejects.toThrow("nothing was sent")
  })
})

describe("email from outside", () => {
  it("only comes in with the secret, for an address that is on", async () => {
    const wes = await member("wes")
    const address = `wes@${DOMAIN}`
    expect(await arrive(address, email("Too early"))).toBe(404)
    await wes.client.api.setMailAddress(true)
    await until(() => user(wes).mail?.addresses.includes("wes"), "the address")
    expect(await arrive(address, email("Wrong"), "x".repeat(40))).toBe(401)
    expect(await arrive("wes@elsewhere.test", email("Wrong"))).toBe(404)
    expect(await arrive(`nobody_here@${DOMAIN}`, email("Wrong"))).toBe(404)
    expect(await arrive("", email("Wrong"))).toBe(404)

    wes.client.stop()
    const body = "your-code-is-481516"
    expect(await arrive(`Wes+shop@${DOMAIN}`, email("Order", "", body))).toBe(200)
    const seen = await everything()
    for (const word of [body, "orders@shop.example", "Subject: Order"]) {
      expect(seen.includes(word), word).toBe(false)
    }
    // Delivered a second time, which senders do when they miss our answer.
    expect(await arrive(`Wes+shop@${DOMAIN}`, email("Order", "", body))).toBe(200)
    await wes.online()
    expect(mails(wes)).toHaveLength(1)
    expect(mails(wes)[0]).toMatchObject({ outside: true, text: body, subject: "Order" })
    expect(mails(wes)[0]!.from).toEqual({ name: "Shop", address: "orders@shop.example" })

    await wes.client.api.setMailAddress(false)
    expect(await arrive(address, email("Too late"))).toBe(404)
  })

  it("comes in through the Worker, which tells senders what is final", async () => {
    const ike = await member("ike")
    await ike.client.api.setMailAddress(true)
    const env = { WHISPR_URL: server.address, MAIL_SECRET: SECRET }
    const deliver = async (to: string, body: string, secret = SECRET) => {
      let rejected = ""
      const setReject = (reason: string) => (rejected = reason)
      const message = { to, raw: new Response(body).body, setReject }
      await worker.email(message, { ...env, MAIL_SECRET: secret })
      return rejected
    }
    expect(await deliver(`ike@${DOMAIN}`, email("Through the Worker"))).toBe("")
    await until(() => mailed(ike, "Through the Worker"), "the email")
    expect(await deliver(`nobody_here@${DOMAIN}`, email("Lost"))).toBe("No such mailbox")
    vi.stubGlobal("fetch", async () => new Response(null, { status: 413 }))
    expect(await deliver(`ike@${DOMAIN}`, email("Huge"))).toBe("This mail is too large")
    vi.unstubAllGlobals()
    await expect(deliver(`ike@${DOMAIN}`, email("Later"), "wrong")).rejects.toThrow("401")
  })

  it("asks senders to try later when the server is full", async () => {
    const jan = await member("jan")
    await jan.client.api.setMailAddress(true)
    const { config } = server.ctx
    const limit = config.UPLOAD_LIMIT_MB
    config.UPLOAD_LIMIT_MB = 0
    expect(await arrive(`jan@${DOMAIN}`, email("Wait"))).toBe(503)
    config.UPLOAD_LIMIT_MB = limit
    expect(await arrive(`jan@${DOMAIN}`, email("Wait"))).toBe(200)
  })

  it("reads files, threads, HTML and damaged mail", async () => {
    const xia = await member("xia")
    await xia.client.api.setMailAddress(true)
    const parts = [
      'Content-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nsee file\r\n--b',
      'Content-Type: text/csv\r\nContent-Disposition: attachment; filename="a/../b.csv"\r\n\r\n1,2\r\n--b--',
    ].join("\r\n")
    await arrive(`xia@${DOMAIN}`, `Message-ID: <1@shop>\r\nSubject: First\r\n${parts}`)
    await arrive(`xia@${DOMAIN}`, email("Second", "References: <0@x> <1@shop>\r\n"))
    await arrive(`xia@${DOMAIN}`, email("Page", "Content-Type: text/html\r\n", "<p>Hi</p>"))
    await arrive(`xia@${DOMAIN}`, "\0\0 not an email at all")
    await until(() => mails(xia).length === 4, "all of it")
    const firstMail = mailed(xia, "First")!
    expect(firstMail.text).toBe("see file")
    expect(firstMail.files).toMatchObject([{ name: "a/../b.csv", mime: "text/csv" }])
    expect(firstMail.from.address).toBe("unknown sender")
    expect(mailed(xia, "Second")!.thread).toBe(firstMail.thread)
    expect(mailed(xia, "Page")!.text).toBe("<p>Hi</p>")
    // Looks the same as text, so it stays text.
    expect(mailed(xia, "Page")!.html).toBeUndefined()

    const page = [
      'Content-Type: multipart/related; boundary="b"\r\n\r\n--b\r\nContent-Type: text/html\r\n\r\n<img src="cid:logo@shop">\r\n--b',
      "Content-Type: image/png\r\nContent-ID: <logo@shop>\r\nContent-Disposition: inline\r\n\r\nabc\r\n--b--",
    ].join("\r\n")
    await arrive(`xia@${DOMAIN}`, `Subject: Pictures\r\n${page}`)
    await until(() => mailed(xia, "Pictures"), "the one with a picture")
    expect(mailed(xia, "Pictures")).toMatchObject({
      html: expect.stringContaining('<img src="cid:logo@shop">') as string,
      files: [{ mime: "image/png", cid: "logo@shop" }],
    })
  })

  it("never gives an address to a second person", async () => {
    const old = await member("yan")
    await old.client.api.setMailAddress(true)
    await old.client.updateMe({ username: "yan_new" })
    // A new name has to earn the badge again.
    expect(await arrive(`yan@${DOMAIN}`, email("Too early"))).toBe(404)
    await badge(old, true)
    const next = await member("yan")
    await expect(next.client.api.setMailAddress(true)).rejects.toThrow("can't be used")
    await arrive(`yan@${DOMAIN}`, email("Password reset"))
    await until(() => mailed(old, "Password reset"), "the first owner's mail")
    expect(mails(next)).toEqual([])
    await old.client.deleteAccount("correct horse battery")
    expect(await arrive(`yan@${DOMAIN}`, email("Password reset 2"))).toBe(404)
    await expect(next.client.api.setMailAddress(true)).rejects.toThrow("can't be used")
  })

  it("keeps back the addresses that prove who owns a domain", async () => {
    const poser = await member("postmaster")
    await expect(poser.client.api.setMailAddress(true)).rejects.toThrow("can't be used")
  })

  it("doesn't exist unless it is set up", async () => {
    const plain = await startServer()
    const zoe = new Browser(plain)
    await zoe.register("zoe")
    expect(user(zoe).mail).toBeNull()
    await expect(zoe.client.api.setMailAddress(true)).rejects.toThrow("doesn't receive email")
    const response = await fetch(`${plain.address}/mail/outside`, { method: "POST" })
    expect(response.status).toBe(404)
    zoe.client.stop()
    await plain.stop()
    await expect(startServer({ MAIL_DOMAIN: DOMAIN })).rejects.toThrow("together")
  })
})

it("cleans up mail only once nobody can come for it", async () => {
  const [abe, bea] = await Promise.all(["abe", "bea"].map((name) => member(name)))
  bea!.client.stop()
  const id = await send(abe!, [bea!], "Waiting")
  const { db } = server.ctx
  const old = new Date(Date.now() - 60 * 86_400_000)
  await db.update(schema.mail).set({ at: old }).where(eq(schema.mail.id, id))
  const [row] = await db.select().from(schema.mail).where(eq(schema.mail.id, id))
  await db.update(schema.blobs).set({ at: old }).where(eq(schema.blobs.id, row!.blobId))
  await cleanUp(server.ctx)
  expect(await readdir(server.blobDir)).toContain(row!.blobId)
  await db
    .update(schema.devices)
    .set({ revokedAt: new Date() })
    .where(eq(schema.devices.userId, bea!.id))
  await cleanUp(server.ctx)
  expect(await db.select().from(schema.mail).where(eq(schema.mail.id, id))).toEqual([])
  expect(await readdir(server.blobDir)).not.toContain(row!.blobId)
})
