import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { APP_ORIGIN } from "@whispr/protocol"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Browser, ORIGIN, befriend, startServer, until, type TestServer } from "./harness.ts"

let server: TestServer
let appsDir: string
const open: Browser[] = []
const browser = (origin?: string, store?: Browser["store"]) => {
  const made = new Browser(server, store, origin)
  open.push(made)
  return made
}
beforeAll(async () => {
  appsDir = await mkdtemp(join(tmpdir(), "whispr-apps-"))
  await writeFile(join(appsDir, "apps.json"), '{"version":"9.9.9"}')
  await writeFile(join(appsDir, "whispr.exe"), "installer")
  server = await startServer({ APPS_DIR: appsDir })
})
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
  await rm(appsDir, { recursive: true })
})

const picture = new Uint8Array(300_000).map((_, index) => index % 251)
const sendPicture = (from: Browser, chat: string) =>
  from.client.sendFile(chat, { name: "cat.png", mime: "image/png", data: picture })

/** A browser with some history, and an app signed in to the same account and approved. */
async function withApp(name: string) {
  const web = await browser().register(name)
  const friend = await browser().register(`${name}_friend`)
  const chat = await befriend(web, friend)
  return { web, friend, chat, app: await addApp(web, name, chat) }
}
async function addApp(web: Browser, name: string, chat: string) {
  const app = await browser(APP_ORIGIN).login(name)
  await web.client.api.approveDevice(app.client.me!.deviceId)
  await web.client.sync()
  await until(() => app.client.conversations.get(chat)?.ready, "the app to join")
  return app
}

describe("installed apps", () => {
  it("signs in with a token of its own, and never with a cookie", async () => {
    const { app, friend, chat } = await withApp("installed")
    expect(app.cookie).toBe("")
    expect(app.token).toHaveLength(43)
    const id = await friend.client.sendText(chat, "hello app")
    await until(() => app.client.message(id), "the live message")
    await app.client.logout()
    expect((await app.call("GET", "/me")).status).toBe(401)
  })

  it("doesn't give browsers the token, or let one origin use the other's sign-in", async () => {
    const web = await browser().register("onlycookie")
    expect(web.token).toBe("")
    const url = `${server.address}/api/v1/me`
    const token = web.cookie.split("=")[1]!
    const ask = (headers: Record<string, string>) => fetch(url, { headers }).then((r) => r.status)
    expect(await ask({ origin: APP_ORIGIN, cookie: web.cookie })).toBe(401)
    expect(await ask({ origin: ORIGIN, authorization: `Bearer ${token}` })).toBe(401)
    expect(await ask({ authorization: `Bearer ${token}` })).toBe(401)
    const other = { origin: "https://evil.example", cookie: web.cookie }
    expect((await fetch(url, { method: "PATCH", headers: other })).status).toBe(403)
  })

  it("answers preflights for the app and for nobody else", async () => {
    const ask = (origin: string) =>
      fetch(`${server.address}/api/v1/auth/login`, { method: "OPTIONS", headers: { origin } })
    const app = await ask(APP_ORIGIN)
    expect(app.status).toBe(204)
    expect(app.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN)
    const other = await ask("https://evil.example")
    expect(other.status).toBe(403)
    expect(other.headers.get("access-control-allow-origin")).toBeNull()
  })

  it("serves the installers and the list of them", async () => {
    const list = await fetch(`${server.address}/files/apps.json`)
    expect(await list.json()).toEqual({ version: "9.9.9" })
    expect(list.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN)
    const installer = await fetch(`${server.address}/files/whispr.exe`)
    expect(installer.headers.get("content-disposition")).toBe("attachment")
    const nothing = await fetch(`${server.address}/files/nothing.exe`)
    expect(nothing.status).toBe(404)
    expect(nothing.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN)
  })
})

describe("moving history to another device", () => {
  it("brings messages, files and settings, and leaves nothing on the server", async () => {
    const web = await browser().register("mover")
    const friend = await browser().register("mover_friend")
    const chat = await befriend(web, friend)
    const old = await friend.client.sendText(chat, "from before the app")
    await until(() => web.client.message(old), "the old message")
    const photo = await sendPicture(web, chat)
    await web.client.setLocal(chat, { pinned: true })
    await web.client.setGroupInfo(chat, { name: "", description: "", expiresIn: 3600 })
    await until(
      () => friend.client.conversations.get(chat)?.settings.expiresIn,
      "the timer to reach the friend",
    )
    const brief = await friend.client.sendText(chat, "gone in an hour")
    await until(() => web.client.message(brief), "the disappearing message")

    const app = await addApp(web, "mover", chat)
    expect(await app.client.message(old)).toBeUndefined()
    const done: object[] = []
    web.client.on("history-moved", (result) => done.push(result))
    web.transmitted.length = 0
    await web.client.sendHistory(app.client.me!.deviceId)
    await until(() => done.length, "the app to confirm")

    expect(done[0]).toMatchObject({ missing: 0 })
    expect((await app.client.message(old))?.body).toBe("from before the app")
    const { file } = (await app.client.message(photo))!
    expect(await app.store.get(`file:${file!.blobId}`)).toEqual(picture)
    const expiring = await app.store.get<[string, object][]>("expiring")
    expect(expiring?.map(([id]) => id)).toContain(brief)
    expect(web.transmitted.join()).not.toContain("from before the app")

    // Only the photo itself is still there. The parts were deleted once they arrived.
    await until(async () => {
      const { rows } = await server.ctx.db.execute<{ id: string }>("select id from blobs")
      return rows.length === 1 && rows[0]!.id === file!.blobId
    }, "the parts to be deleted")
    // It shows up nowhere as a message.
    const saved = [...app.client.conversations.values()].find((c) => c.detail.kind === "self")!
    expect(await app.texts(saved.id)).toEqual([])
    expect(await app.notices(saved.id)).toEqual([])
    expect(web.problems).toEqual([])
    expect(app.problems).toEqual([])
  })

  it("finishes later when the app goes away halfway", async () => {
    const { web, friend, chat, app } = await withApp("halfway")
    const id = await friend.client.sendText(chat, "keep me")
    await until(() => web.client.message(id), "the message")
    app.client.stop()
    await app.store.write({ deleteMessages: [id] })
    await web.client.sendHistory(app.client.me!.deviceId)

    const reopened = browser(APP_ORIGIN, app.store)
    reopened.token = app.token
    await reopened.client.restore()
    await reopened.online()
    await until(() => reopened.client.message(id), "the message to arrive after all")
    expect(await reopened.store.keys("history")).toEqual([])
  })

  it("ignores a history sent by somebody else", async () => {
    const { web, friend, chat, app } = await withApp("trusting")
    const part = {
      blobId: crypto.randomUUID(),
      key: btoa("k".repeat(32)),
      iv: btoa("i".repeat(12)),
    }
    const from = friend.client.me!.deviceId
    const to = app.client.me!.deviceId
    // Written straight into the outbox, because the client has no way to do this.
    const clientId = crypto.randomUUID()
    const content = { t: "history", from, to, part, last: true }
    const entry = { clientId, conversationId: chat, content, queuedAt: Date.now() }
    await friend.store.write({ set: { [`outbox:${clientId}`]: entry } })
    await friend.client.sync()
    const after = await friend.client.sendText(chat, "after the forgery")
    await until(() => app.client.message(after), "the next message")
    expect(await app.store.keys("history")).toEqual([])
    expect(web.problems).toEqual([])
  })

  it("only lets the person who uploaded a file delete it", async () => {
    const { web, friend, chat } = await withApp("uploader")
    const id = await sendPicture(web, chat)
    const { blobId } = (await web.client.message(id))!.file!
    expect((await friend.call("DELETE", `/blobs/${blobId}`)).status).toBe(404)
    expect((await web.call("DELETE", `/blobs/${blobId}`)).status).toBe(200)
    expect((await web.call("GET", `/blobs/${blobId}`)).status).toBe(404)
  })
})
