import { randomUUID } from "node:crypto"
import { schema } from "@whispr/database"
import { closeCodes } from "@whispr/protocol"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { cleanUp } from "../src/worker.ts"
import {
  Browser,
  ORIGIN,
  PASSWORD,
  befriend,
  startServer,
  until,
  type TestServer,
} from "./harness.ts"

let server: TestServer
const open: Browser[] = []
const browser = () => {
  const made = new Browser(server)
  open.push(made)
  return made
}
let alice: Browser, bob: Browser, mallory: Browser
let chat: string
beforeAll(async () => {
  server = await startServer()
  alice = await browser().register("alice")
  bob = await browser().register("bob")
  mallory = await browser().register("mallory")
  chat = await befriend(alice, bob)
})
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
})

describe("someone outside the conversation", () => {
  it("is refused on every conversation route", async () => {
    const detail = await alice.client.api.conversation(chat)
    const message = { clientId: randomUUID(), generation: 1, epoch: 1, ciphertext: "AAAA" }
    const commit = {
      clientId: randomUUID(),
      found: false,
      generation: detail.generation,
      epoch: detail.epoch,
      commit: "AAAA",
      welcome: null,
      added: [],
      removed: [],
    }
    const attempts: [string, string, unknown?][] = [
      ["GET", ""],
      ["GET", "/messages?after=0"],
      ["POST", "/messages", message],
      ["POST", "/commits", commit],
      ["POST", "/claim", { deviceIds: detail.devices.map((d) => d.id) }],
      ["POST", "/rejoin"],
      ["POST", "/read", { seq: 1 }],
      ["POST", "/accept"],
      ["POST", "/decline"],
      ["PATCH", "", { announceOnly: true }],
      ["POST", "/members", { userIds: [mallory.id] }],
      ["PATCH", `/members/${alice.id}`, { role: "member" }],
      ["DELETE", `/members/${alice.id}`],
    ]
    for (const [method, path, body] of attempts) {
      const { status } = await mallory.call(method, `/conversations/${chat}${path}`, body)
      expect([method, path, status]).toEqual([method, path, 404])
    }
    expect((await alice.client.api.conversations()).map((c) => c.id)).toContain(chat)
    expect(await mallory.client.api.conversations()).toEqual([])
  })

  it("cannot open an attachment, even knowing its id", async () => {
    const data = new TextEncoder().encode("private")
    const id = await alice.client.sendFile(chat, { name: "a.txt", mime: "text/plain", data })
    const { blobId } = (await alice.client.message(id))!.file!
    expect((await mallory.call("GET", `/blobs/${blobId}`)).status).toBe(404)
    const anonymous = await fetch(`${server.address}/api/v1/blobs/${blobId}`)
    expect(anonymous.status).toBe(401)
    const upload = mallory.client.api.upload(new Uint8Array(4), chat)
    await expect(upload).rejects.toMatchObject({ status: 404 })
  })

  it("receives no events, and cannot inject typing", async () => {
    const seen: string[] = []
    bob.client.on("typing", ({ userId }) => seen.push(userId))
    mallory.client.typing(chat)
    alice.client.typing(chat)
    await until(() => seen.length > 0, "alice typing")
    expect(seen).toEqual([alice.id])
    expect(mallory.received).toEqual([])
    expect(mallory.client.conversations.size).toBe(0)
  })

  it("cannot touch another account's devices or files", async () => {
    const device = alice.client.me!.deviceId
    expect((await mallory.call("POST", `/devices/${device}/approve`)).status).toBe(404)
    expect((await mallory.call("DELETE", `/devices/${device}`)).status).toBe(404)
    const avatar = await alice.client.api.upload(new Uint8Array([1, 2, 3]), null)
    expect((await mallory.call("PATCH", "/me", { avatarId: avatar })).status).toBe(404)
  })
})

describe("a member with a modified client", () => {
  it("cannot evict a legitimate device or add an outsider", async () => {
    const { generation, epoch, devices } = await alice.client.api.conversation(chat)
    const bobs = devices.find((d) => d.userId === bob.id)!.id
    const base = { found: false, generation, epoch, commit: "AAAA" }
    const evict = { ...base, clientId: randomUUID(), welcome: null, added: [], removed: [bobs] }
    expect((await alice.call("POST", `/conversations/${chat}/commits`, evict)).status).toBe(403)
    const outsider = mallory.client.me!.deviceId
    const sneak = {
      ...base,
      clientId: randomUUID(),
      welcome: "AAAA",
      added: [outsider],
      removed: [],
    }
    expect((await alice.call("POST", `/conversations/${chat}/commits`, sneak)).status).toBe(409)
    const reset = {
      ...base,
      clientId: randomUUID(),
      found: true,
      generation: generation + 1,
      epoch: 0,
      welcome: null,
      added: [],
      removed: [],
    }
    expect((await alice.call("POST", `/conversations/${chat}/commits`, reset)).status).toBe(409)
    const claimed = await alice.call("POST", `/conversations/${chat}/claim`, {
      deviceIds: [outsider, bobs],
    })
    expect(claimed.body).toEqual([])
  })
})

describe("sessions and requests from elsewhere", () => {
  it("needs a session everywhere and hides the cookie from scripts", async () => {
    const anonymous = browser()
    for (const path of ["/me", "/conversations", "/contacts", "/devices", "/admin/overview"]) {
      expect((await anonymous.call("GET", path)).status).toBe(401)
    }
    const response = await fetch(`${server.address}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ username: "alice", password: "wrong wrong wrong", device: null }),
    })
    expect(response.status).toBe(400)
    const fresh = browser()
    const cookies: string[] = []
    const original = fresh.fetch
    fresh.fetch = async (...args) => {
      const result = await original(...args)
      cookies.push(...result.headers.getSetCookie())
      return result
    }
    await fresh.register("cookie_check")
    expect(cookies[0]).toMatch(/^__Host-whispr=/)
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict"]) expect(cookies[0]).toContain(flag)
  })

  it("rejects writes and sockets from another origin", async () => {
    const headers = { cookie: alice.cookie, "content-type": "application/json" }
    for (const origin of [undefined, "https://evil.test", "null"]) {
      const response = await fetch(`${server.address}/api/v1/auth/logout`, {
        method: "POST",
        headers: { ...headers, ...(origin && { origin }) },
        body: "{}",
      })
      expect(response.status).toBe(403)
    }
    const socket = new WebSocket(alice.client.api.socketUrl(), {
      headers: { cookie: alice.cookie, origin: "https://evil.test" },
    } as never)
    const outcome = await new Promise((resolve) => {
      socket.onopen = () => resolve("open")
      socket.onerror = () => resolve("refused")
    })
    expect(outcome).toBe("refused")
  })

  it("accepts the address it moved from, for requests and sockets", async () => {
    const old = "https://old.whispr.test"
    const moved = await startServer({ OLD_ORIGIN: `${old}/` })
    const uma = await new Browser(moved, undefined, old).register("uma")
    const vic = await new Browser(moved).register("vic")
    await befriend(uma, vic)
    for (const person of [uma, vic]) person.client.stop()
    const stranger = new Browser(moved, undefined, "https://evil.test")
    expect((await stranger.call("POST", "/auth/logout", {})).status).toBe(403)
    await moved.stop()
  })

  const connect = async (cookie: string, first?: string) => {
    const socket = new WebSocket(alice.client.api.socketUrl(), {
      headers: { cookie, origin: ORIGIN },
    } as never)
    if (first !== undefined) socket.onopen = () => socket.send(first)
    return new Promise<number>((resolve) => (socket.onclose = ({ code }) => resolve(code)))
  }
  it("closes sockets that are anonymous, malformed or speak another version", async () => {
    expect(await connect("")).toBe(closeCodes.unauthorized)
    expect(await connect(alice.cookie, '{"t":"hello","v":99}')).toBe(closeCodes.unsupportedVersion)
    expect(await connect(alice.cookie, "not json")).toBe(1007)
    expect(await connect(alice.cookie, '{"t":"subscribe","conversationId":"x"}')).toBe(1008)
  })

  it("answers wrong passwords and unknown names alike", async () => {
    const attempt = async (username: string) => {
      try {
        await browser().client.login({ username, password: "not the password" }, "x")
      } catch (error) {
        return (error as Error).message
      }
    }
    expect(await attempt("alice")).toBe(await attempt("nobody_here"))
  })
})

describe("people", () => {
  it("limits an unanswered request, and opens up once accepted", async () => {
    const a = await browser().register("asker")
    const b = await browser().register("asked")
    const id = await a.client.open({ kind: "dm", userId: b.id })
    const sent: string[] = []
    for (let n = 0; n < 4; n++) sent.push(await a.client.sendText(id, `hello ${n}`))
    await until(async () => (await a.client.message(sent[3]!))?.status === "failed", "the limit")
    await until(async () => (await b.texts(id)).length === 3, "three messages")
    const seen = a.client.conversations.get(id)!.detail.members.find((m) => m.user.id === b.id)!
    expect([seen.state, seen.deliveredSeq]).toEqual(["request", 0])
    await b.client.api.accept(id)
    const more = await a.client.sendText(id, "thanks")
    await until(() => b.client.message(more), "delivery after accepting")
    expect((await a.client.api.contacts()).map((c) => c.user.username)).toEqual(["asked"])
  })

  it("lets a request be declined", async () => {
    const a = await browser().register("pushy")
    const b = await browser().register("busy")
    const id = await a.client.open({ kind: "dm", userId: b.id })
    await b.client.api.decline(id)
    await until(() => a.client.conversations.get(id)?.left, "the request to close")
  })

  it("ends a direct conversation for both people, who can start again", async () => {
    const a = await browser().register("ender")
    const b = await browser().register("ended")
    const id = await befriend(a, b)
    await expect(mallory.client.api.removeMember(id, mallory.id)).rejects.toMatchObject({
      status: 404,
    })
    await expect(a.client.api.removeMember(id, b.id)).rejects.toMatchObject({ status: 403 })
    await a.client.api.removeMember(id, a.id)
    await until(() => a.client.conversations.get(id)?.left, "it to close here")
    await until(() => b.client.conversations.get(id)?.left, "it to close there")
    const again = await b.client.open({ kind: "dm", userId: a.id })
    expect(again).not.toBe(id)
    const message = await b.client.sendText(again, "hello again")
    await until(() => a.client.message(message), "delivery in the new one")
  })

  it("blocks in both directions without saying so", async () => {
    const a = await browser().register("blocker")
    const b = await browser().register("blocked")
    const id = await befriend(a, b)
    await a.client.api.block(b.id)
    const message = await b.client.sendText(id, "why")
    await until(async () => (await b.client.message(message))?.status === "failed", "refusal")
    expect((await b.client.message(message))?.error).not.toMatch(/block/i)
    await expect(b.client.api.lookup("blocker")).rejects.toMatchObject({ status: 404 })
    expect(await b.client.api.contacts()).toEqual([])
  })

  it("tells contacts at once when somebody hides, unfriends or blocks", async () => {
    const watcher = await browser().register("watcher")
    const hide = async (name: string, act: (other: Browser) => Promise<unknown>) => {
      const other = await browser().register(name)
      await befriend(watcher, other)
      const online = async () =>
        (await watcher.client.api.contacts()).some((c) => c.user.id === other.id && c.online)
      expect(await online()).toBe(true)
      let told = false
      const off = watcher.client.on("contacts", () => (told = true))
      await act(other)
      await until(() => told, `${name} to look offline`, 3000)
      off()
      expect(await online()).toBe(false)
    }
    await hide("hider", ({ client }) =>
      client.updateMe({ privacy: { ...client.me!.privacy, presence: "nobody" } }),
    )
    await hide("unfriender", ({ client }) => client.api.removeContact(watcher.id))
    await hide("goodbye", ({ client }) => client.api.block(watcher.id))
  })

  it("honours discovery, profile and message settings", async () => {
    const shy = await browser().register("shy")
    const { privacy } = shy.client.me!
    await shy.client.updateMe({
      bio: "private bio",
      privacy: { ...privacy, profile: "contacts", messages: "contacts" },
    })
    expect((await mallory.client.api.lookup("shy")).bio).toBe("")
    await expect(mallory.client.open({ kind: "dm", userId: shy.id })).rejects.toMatchObject({
      code: "not_accepting_messages",
    })
    await shy.client.updateMe({ privacy: { ...privacy, discoverable: false } })
    await expect(mallory.client.api.lookup("shy")).rejects.toMatchObject({ status: 404 })
  })

  it("keeps both of two privacy changes made at the same moment", async () => {
    const { client } = await browser().register("quick")
    await Promise.all([
      client.updateMe({ privacy: { messages: "contacts" } }),
      client.updateMe({ privacy: { typing: false } }),
    ])
    expect((await client.api.me()).privacy).toMatchObject({
      messages: "contacts",
      typing: false,
      presence: "contacts",
    })
  })

  it("keeps conversations when a username changes", async () => {
    const a = await browser().register("oldname")
    const b = await browser().register("renamefriend")
    const id = await befriend(a, b)
    await a.client.updateMe({ username: "newname" })
    await until(
      () =>
        b.client.conversations.get(id)?.detail.members.some((m) => m.user.username === "newname"),
      "the new name",
    )
    await expect(b.client.updateMe({ username: "newname" })).rejects.toMatchObject({ status: 409 })
    const message = await a.client.sendText(id, "same chat")
    await until(() => b.client.message(message), "delivery")
  })
})

describe("moderation", () => {
  it("is invisible to ordinary accounts and needs the password again", async () => {
    const admin = await browser().register("moderator")
    const target = await browser().register("spammer")
    for (const path of ["overview", "reports", "users", "audit"]) {
      expect((await alice.call("GET", `/admin/${path}`)).status).toBe(403)
    }
    const { db } = server.ctx
    await db.update(schema.users).set({ role: "admin" }).where(eq(schema.users.id, admin.id))
    await alice.client.api.report({
      userId: target.id,
      reason: "spam",
      details: "",
      messages: [{ body: "buy now", at: new Date().toISOString() }],
    })
    const [report] = await admin.client.api.adminReports()
    expect(report).toMatchObject({ reason: "spam", messages: [{ body: "buy now" }] })
    const action = { action: "suspend", note: "spam" }
    await expect(
      admin.client.api.adminResolve(report!.id, { ...action, password: "nope" }),
    ).rejects.toMatchObject({ status: 403 })
    await admin.client.api.adminResolve(report!.id, { ...action, password: PASSWORD })
    await until(() => target.client.me === null, "the suspended client to sign out")
    await expect(
      browser().client.login({ username: "spammer", password: PASSWORD }, "x"),
    ).rejects.toMatchObject({ code: "account_suspended" })
    expect((await admin.client.api.adminAudit())[0]).toMatchObject({ action: "report.suspend" })
  })
})

describe("limits and retention", () => {
  it("rate limits logins", async () => {
    const strict = await startServer({ RATE_LIMIT_SCALE: "1" })
    const attacker = new Browser(strict)
    const codes: unknown[] = []
    for (let n = 0; n < 22; n++) {
      const attempt = attacker.client.login({ username: `u${n}xx`, password: "guess" }, "x")
      codes.push(await attempt.catch((error: { status: number }) => error.status))
    }
    await strict.stop()
    expect(codes.slice(0, 20)).toEqual(Array(20).fill(401))
    expect(codes.slice(20)).toEqual([429, 429])
  })

  it("rejects files over the limit and leaves nothing behind", async () => {
    const { readdir } = await import("node:fs/promises")
    const before = await readdir(server.blobDir)
    const big = new Uint8Array(300 * 1024)
    await expect(alice.client.api.upload(big, null)).rejects.toMatchObject({ status: 413 })
    expect(await readdir(server.blobDir)).toEqual(before)
  })

  it("stops everyone's uploads at the server's limit, even at the same moment", async () => {
    const { readdir } = await import("node:fs/promises")
    const small = await startServer({ UPLOAD_LIMIT_MB: "1" })
    const one = await new Browser(small).register("filler_one")
    const two = await new Browser(small).register("filler_two")
    const quarter = new Uint8Array(256 * 1024)
    const results = await Promise.allSettled(
      [one, two, one, two, one, two, one, two].map((b) => b.client.api.upload(quarter, null)),
    )
    const refused = results.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []))
    const files = await readdir(small.blobDir)
    for (const b of [one, two]) b.client.stop()
    await small.stop()
    expect(refused).toHaveLength(4)
    for (const reason of refused) {
      expect(reason).toMatchObject({ status: 413, code: "storage_full" })
    }
    expect(files).toHaveLength(4)
  })

  it("pauses uploads and messages when the disk is nearly full, and still lets people in", async () => {
    const full = await startServer({ MIN_FREE_DISK_MB: "1000000000" })
    const person = await new Browser(full).register("squeezed")
    const nowhere = `/conversations/${randomUUID()}`
    const sealed = { clientId: randomUUID(), generation: 0, epoch: 0 }
    const answers = [
      await person.call("POST", `${nowhere}/messages`, { ...sealed, ciphertext: "AAAA" }),
      await person.call("POST", `${nowhere}/commits`, {
        ...sealed,
        commit: "AAAA",
        welcome: null,
        added: [],
        removed: [],
        found: false,
      }),
    ]
    const upload = await person.fetch(`${full.address}/api/v1/blobs`, {
      method: "POST",
      body: new Uint8Array(4),
      headers: { "content-type": "application/octet-stream" },
    })
    answers.push({ status: upload.status, body: (await upload.json()) as never })
    const me = await person.call("GET", "/me")
    person.client.stop()
    await full.stop()
    for (const answer of answers) {
      expect(answer).toMatchObject({ status: 503, body: { error: { code: "storage_full" } } })
    }
    expect(me.status).toBe(200)
  })

  it("deletes delivered ciphertext, and a device that missed it rejoins", async () => {
    const a = await browser().register("clean_a")
    const b = await browser().register("clean_b")
    const id = await befriend(a, b)
    const { db } = server.ctx
    const left = async () => {
      const rows = await db.select().from(schema.messages)
      return rows.filter((row) => row.conversationId === id).length
    }
    const age = (interval: string) =>
      db.execute(
        sql`update ${schema.messages} set at = at - ${interval}::interval where conversation_id = ${id}`,
      )
    b.client.stop()
    const unread = await a.client.sendText(id, "undelivered")
    await until(async () => (await a.client.message(unread))?.seq, "sent")
    await age("2 hours")
    await cleanUp(server.ctx)
    expect(await left()).toBeGreaterThan(0)

    await age("31 days")
    await cleanUp(server.ctx)
    expect(await left()).toBe(0)
    await b.online()
    await until(() => b.client.conversations.get(id)?.ready, "b to rejoin")
    await until(
      async () => (await b.notices(id)).some((n) => n.type === "history-gap"),
      "the gap notice",
    )
    const next = await a.client.sendText(id, "we're back")
    await until(() => b.client.message(next), "delivery after the gap")
  })

  it("erases an account on request", async () => {
    const a = await browser().register("leaver")
    const b = await browser().register("stayer")
    const id = await befriend(a, b)
    const userId = a.id
    await expect(a.client.deleteAccount("wrong")).rejects.toMatchObject({ status: 403 })
    await a.client.deleteAccount(PASSWORD)
    const { db } = server.ctx
    expect(await db.select().from(schema.users).where(eq(schema.users.id, userId))).toEqual([])
    expect(await a.store.keys("")).toEqual([])
    await until(
      () => b.client.conversations.get(id)?.detail.members.length === 1,
      "the friend to see it",
    )
  })
})
