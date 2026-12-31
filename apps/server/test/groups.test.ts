import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Browser, befriend, startServer, until, type TestServer } from "./harness.ts"

let server: TestServer
const open: Browser[] = []
let owner: Browser, ann: Browser, ben: Browser, outsider: Browser
beforeAll(async () => {
  server = await startServer()
  ;[owner, ann, ben, outsider] = (await Promise.all(
    ["owner", "ann", "ben", "outsider"].map((name) => {
      const made = new Browser(server)
      open.push(made)
      return made.register(name)
    }),
  )) as [Browser, Browser, Browser, Browser]
  await befriend(owner, ann)
  await befriend(owner, ben)
})
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
})
const arrives = (at: Browser, id: string) =>
  until(() => at.client.message(id), `message for ${at.client.me?.username}`)
const newGroup = async (people: Browser[], name: string) => {
  const id = await owner.client.open(
    { kind: "group", userIds: people.map((p) => p.id) },
    { name, description: "" },
  )
  for (const person of people) {
    await until(
      () => person.client.conversations.get(id)?.settings.name === name,
      `${person.client.me?.username} to see the group`,
    )
  }
  return id
}

describe("groups", () => {
  it("delivers to everyone, with an encrypted name", async () => {
    const id = await newGroup([ann, ben], "Secret Book Club")
    const message = await ann.client.sendText(id, "chapter one")
    await Promise.all([arrives(owner, message), arrives(ben, message)])
    expect((await ben.client.message(message))?.senderId).toBe(ann.id)
    expect(open.flatMap((b) => b.transmitted).join("")).not.toContain("Secret Book Club")
  })

  it("adds someone who can read from then on, but not before", async () => {
    const id = await newGroup([ann], "Growing")
    const before = await owner.client.sendText(id, "just us")
    await arrives(ann, before)
    await owner.client.change(id, () => owner.client.api.addMembers(id, [ben.id]))
    await until(() => ben.client.conversations.get(id)?.settings.name === "Growing", "the name")
    const after = await ann.client.sendText(id, "hi ben")
    await arrives(ben, after)
    expect(await ben.client.message(before)).toBeUndefined()
    await until(
      async () => (await ann.notices(id)).some((n) => n.type === "added"),
      "the added notice",
    )
  })

  it("locks out someone who is removed", async () => {
    const id = await newGroup([ann, ben], "Shrinking")
    const { epoch } = await owner.client.api.conversation(id)
    await owner.client.change(id, () => owner.client.api.removeMember(id, ben.id))
    await until(() => ben.client.conversations.get(id)?.left, "ben to notice")
    expect((await owner.client.api.conversation(id)).epoch).toBeGreaterThan(epoch)
    const secret = await ann.client.sendText(id, "ben is out")
    await arrives(owner, secret)
    expect(await ben.client.message(secret)).toBeUndefined()
    expect((await ben.call("GET", `/conversations/${id}/messages?after=0`)).status).toBe(404)
  })

  it("re-keys after someone leaves, before the next message", async () => {
    const id = await newGroup([ann, ben], "Leaving")
    await ann.call("DELETE", `/conversations/${id}/members/${ann.id}`)
    const next = await ben.client.sendText(id, "she left")
    await arrives(owner, next)
    const detail = await owner.client.api.conversation(id)
    expect(detail.devices.every((d) => d.live && d.userId !== ann.id)).toBe(true)
  })

  it("enforces roles on the server", async () => {
    const id = await newGroup([ann, ben], "Roles")
    const path = `/conversations/${id}`
    const status = async (who: Browser, method: string, to: string, body?: unknown) =>
      (await who.call(method, path + to, body)).status
    expect(await status(ann, "PATCH", "", { announceOnly: true })).toBe(403)
    expect(await status(ann, "DELETE", `/members/${ben.id}`)).toBe(403)
    expect(await status(ann, "PATCH", `/members/${ann.id}`, { role: "admin" })).toBe(403)
    expect(await status(owner, "PATCH", `/members/${ann.id}`, { role: "admin" })).toBe(200)
    expect(await status(ann, "PATCH", `/members/${ben.id}`, { role: "admin" })).toBe(403)
    expect(await status(ann, "DELETE", `/members/${owner.id}`)).toBe(403)
    expect(await status(ann, "PATCH", "", { announceOnly: true })).toBe(200)

    await until(() => ben.client.conversations.get(id)?.detail.announceOnly, "announce mode")
    const refused = await ben.client.sendText(id, "can I talk?")
    await until(async () => (await ben.client.message(refused))?.status === "failed", "refusal")
    const allowed = await ann.client.sendText(id, "announcement")
    await arrives(ben, allowed)
  })

  it("ignores a rename or pin from someone without the right", async () => {
    const id = await newGroup([ann, ben], "Proper Name")
    const message = await owner.client.sendText(id, "pin me")
    await arrives(ann, message)
    await ann.client.setGroupInfo(id, { name: "Hacked", description: "", expiresIn: null })
    await ann.client.pin((await ann.client.message(message))!, true)
    const marker = await ann.client.sendText(id, "marker")
    await Promise.all([arrives(owner, marker), arrives(ben, marker)])
    expect(ben.client.conversations.get(id)?.settings.name).toBe("Proper Name")
    expect((await owner.client.message(message))?.pinned).toBeFalsy()
  })

  it("passes ownership on, and refuses strangers", async () => {
    const id = await newGroup([ann, ben], "Heirs")
    await owner.call("PATCH", `/conversations/${id}/members/${ben.id}`, { role: "admin" })
    await owner.call("DELETE", `/conversations/${id}/members/${owner.id}`)
    const detail = await ann.client.api.conversation(id)
    expect(detail.members.find((m) => m.user.id === ben.id)?.role).toBe("owner")
    // Group invites default to contacts only.
    const cold = await outsider.call("POST", "/conversations", { kind: "group", userIds: [ann.id] })
    expect(cold).toMatchObject({ status: 403, body: { error: { code: "not_accepting_messages" } } })
  })
})
