import { schema } from "@whispr/database"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { cleanUp } from "../src/worker.ts"
import { Browser, PASSWORD, befriend, startServer, until, type TestServer } from "./harness.ts"

const { officialMessages, users } = schema
let server: TestServer
let admin: Browser
const open: Browser[] = []
const join = async (name: string) => {
  const made = new Browser(server)
  open.push(made)
  return made.register(name)
}
const act = (target: string, action: object, password = PASSWORD) =>
  admin.client.api.adminModerate(target, { ...action, reason: "testing", password })
const profile = async (id: string) => (await admin.client.api.adminUser(id)).user

beforeAll(async () => {
  server = await startServer()
  admin = await join("boss")
  await server.ctx.db.update(users).set({ role: "admin" }).where(eq(users.id, admin.id))
})
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
})

describe("badges", () => {
  it("come from admins only, reach everyone, and go when the username changes", async () => {
    const star = await join("star")
    const fan = await join("fan")
    const chat = await befriend(star, fan)
    const seen = () =>
      fan.client.conversations.get(chat)!.detail.members.find((m) => m.user.id === star.id)!.user
    expect(seen()).toMatchObject({ verified: false, staff: false })

    await star.call("PATCH", "/me", { displayName: "Star", verified: true, staff: true })
    expect(await profile(star.id)).toMatchObject({ verified: false, staff: false })
    const badges = { action: "badges", verified: true, staff: true }
    const forged = { ...badges, reason: "please", password: PASSWORD }
    expect((await star.call("POST", `/admin/users/${star.id}/moderate`, forged)).status).toBe(403)
    await expect(act(star.id, badges, "wrong")).rejects.toMatchObject({ status: 403 })
    expect(await profile(star.id)).toMatchObject({ verified: false, staff: false })

    await act(star.id, badges)
    await until(() => seen().verified && seen().staff, "the badges to arrive")
    await until(() => star.client.me!.verified, "the owner to see them")
    await star.client.updateMe({ displayName: "Still me" })
    expect(star.client.me).toMatchObject({ verified: true, staff: true })
    await star.client.updateMe({ username: "someone_else" })
    expect(star.client.me).toMatchObject({ verified: false, staff: false })
  })
})

describe("the account panel", () => {
  it("resets a name, picture and description, and says so in the audit log", async () => {
    const rude = await join("rude")
    const avatarId = await rude.client.api.upload(new Uint8Array(8), null)
    await rude.client.updateMe({
      displayName: "Something awful",
      bio: "awful bio",
      statusText: "awful status",
      pronouns: "awful",
      avatarId,
      privacy: { profile: "nobody" },
    })
    // Hidden from people, but whoever handles reports has to see it.
    expect(await profile(rude.id)).toMatchObject({ bio: "awful bio", avatarId })
    for (const field of ["displayName", "avatar", "description"]) {
      await act(rude.id, { action: "reset", field })
    }
    const clean = { displayName: "rude", avatarId: null, bio: "", statusText: "", pronouns: "" }
    expect(await profile(rude.id)).toMatchObject(clean)
    await until(() => rude.client.me!.displayName === "rude", "the person to see it")
    const log = await admin.client.api.adminAudit()
    expect(log.slice(0, 3).map((entry) => entry.action)).toEqual([
      "user.reset.description",
      "user.reset.avatar",
      "user.reset.displayName",
    ])
    // What was removed must not live on in the log.
    expect(JSON.stringify(log)).not.toContain("awful")
  })

  it("needs a reason, and leaves other admins alone", async () => {
    const other = await join("other_admin")
    await server.ctx.db.update(users).set({ role: "admin" }).where(eq(users.id, other.id))
    const reset = { action: "reset", field: "displayName" }
    await expect(act(other.id, reset)).rejects.toMatchObject({ status: 403 })
    const silent = { ...reset, reason: "  ", password: PASSWORD }
    await expect(admin.client.api.adminModerate(other.id, silent)).rejects.toMatchObject({
      status: 400,
    })
  })

  it("shows numbers about an account, never who they talk to", async () => {
    const quiet = await join("quiet")
    const view = await admin.client.api.adminUser(quiet.id)
    expect(view).toMatchObject({ role: "user", suspended: false, devices: 1, storedBytes: 0 })
    expect(Object.keys(view).sort()).toEqual([
      "createdDay",
      "devices",
      "officialMessages",
      "reports",
      "role",
      "storedBytes",
      "suspended",
      "user",
    ])
    expect((await quiet.call("GET", `/admin/users/${admin.id}`)).status).toBe(403)
  })
})

describe("official messages", () => {
  it("arrive live from the official account, for one person, with no way to answer", async () => {
    const reader = await join("reader")
    const stranger = await join("stranger")
    const send = () => act(reader.id, { action: "message", body: "Please pick another name." })
    await expect(send()).rejects.toMatchObject({ status: 409 })
    const official = await join("whispr")
    // Only the name is not enough: anyone could have registered it.
    await expect(send()).rejects.toMatchObject({ status: 409 })
    await act(official.id, { action: "badges", verified: true, staff: true })

    let pushed = 0
    reader.client.on("official", () => pushed++)
    await send()
    await until(() => pushed > 0, "the live event")
    const inbox = await reader.client.api.official()
    expect(inbox.from).toMatchObject({ username: "whispr", verified: true, staff: true })
    expect(inbox.messages).toMatchObject([{ body: "Please pick another name.", read: false }])
    await reader.client.api.readOfficial()
    expect((await reader.client.api.official()).messages).toMatchObject([{ read: true }])
    expect((await stranger.client.api.official()).messages).toEqual([])
    const answer = await reader.call("POST", "/official", { body: "no" })
    expect(answer.status).toBe(404)
    expect((await admin.client.api.adminAudit())[0]).toMatchObject({
      action: "user.message",
      target: "reader",
      note: "testing",
    })

    await server.ctx.db.update(officialMessages).set({ at: new Date(Date.now() - 91 * 86_400_000) })
    await cleanUp(server.ctx)
    expect((await reader.client.api.official()).messages).toEqual([])
  })
})
