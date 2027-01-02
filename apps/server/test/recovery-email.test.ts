import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { schema } from "@whispr/database"
import { eq } from "drizzle-orm"
import pg from "pg"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { codeAt } from "../src/two-step.ts"
import { cleanUp } from "../src/worker.ts"
import { Browser, PASSWORD, startServer, until, type TestServer } from "./harness.ts"

const DOMAIN = "mail.test"
const NEW = "a brand new password"
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
let sent: { from: { email: string }; to: string[]; text: string }[] = []
let fail = false
const service = createServer((request, response) => {
  let body = ""
  request.on("data", (chunk: Buffer) => (body += chunk.toString()))
  request.on("end", () => {
    if (fail) return response.writeHead(422).end("{}")
    sent.push(JSON.parse(body) as (typeof sent)[0])
    response.end(JSON.stringify({ messageId: "id@sender.test" }))
  })
})
let server: TestServer
const open: Browser[] = []
const browser = (at = server) => {
  const made = new Browser(at)
  open.push(made)
  return made
}
const settings = () => ({
  MAIL_DOMAIN: DOMAIN,
  MAIL_SECRET: "s".repeat(40),
  MAIL_SEND_URL: `http://127.0.0.1:${(service.address() as AddressInfo).port}`,
  // Nothing answers there, so every domain is let through.
  MAIL_DNS: "127.0.0.1:9",
})
beforeAll(async () => {
  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve))
  server = await startServer({ ...settings(), RECOVERY_KEY: "k".repeat(40) })
})
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
  service.close()
})
beforeEach(() => {
  sent = []
  fail = false
})

const codeIn = (text: string) => /\b\d{8}\b/.exec(text)![0]
const other = (code: string) => (code === "00000000" ? "11111111" : "00000000")
async function person(name: string, address = `${name}@private-box.test`) {
  const made = await browser().register(name)
  await made.client.api.addRecoveryEmail(PASSWORD, address)
  await made.client.confirmRecoveryEmail(codeIn(sent.at(-1)!.text))
  sent = []
  return made
}
async function ask(name: string, address = `${name}@private-box.test`) {
  await browser().client.api.sendRecoveryCode(name, address)
  await until(() => sent.length > 0, "the code")
  return codeIn(sent.at(-1)!.text)
}
const recover = async (username: string, emailCode: string, code?: string) => {
  const made = browser()
  await made.client.recoverByEmail(
    { username, emailCode, newPassword: NEW, ...(code && { code }) },
    "New browser",
  )
  return made
}
const row = async (id: string) =>
  (await server.ctx.db.select().from(schema.users).where(eq(schema.users.id, id)))[0]!

describe("a recovery email", () => {
  it("counts only once it is confirmed, and needs the password", async () => {
    const amy = await browser().register("amy")
    expect(amy.client.me!.recoveryEmail).toBe(false)
    await expect(amy.client.api.addRecoveryEmail("wrong", "amy@private-box.test")).rejects.toThrow(
      "password is wrong",
    )
    await expect(amy.client.api.addRecoveryEmail(PASSWORD, `amy@${DOMAIN}`)).rejects.toThrow(
      "somewhere else",
    )
    expect(sent).toEqual([])
    await amy.client.api.addRecoveryEmail(PASSWORD, "Amy@private-box.test")
    expect(sent[0]).toMatchObject({
      from: { email: `noreply@${DOMAIN}` },
      to: ["Amy@private-box.test"],
    })
    // Whoever carries the email doesn't have to know whose account it is for.
    expect(JSON.stringify(sent[0]).replaceAll("Amy@private-box.test", "")).not.toMatch(/amy/i)
    expect((await amy.client.api.me()).recoveryEmail).toBe(false)
    const code = codeIn(sent[0]!.text)
    await expect(amy.client.confirmRecoveryEmail(other(code))).rejects.toThrow("doesn't match")
    await amy.client.confirmRecoveryEmail(code)
    expect((await amy.client.api.me()).recoveryEmail).toBe(true)
    await expect(amy.client.confirmRecoveryEmail(code)).rejects.toThrow("doesn't match")
    fail = true
    await expect(amy.client.api.addRecoveryEmail(PASSWORD, "x@private-box.test")).rejects.toThrow()
  })

  it("is nowhere in the database or the logs, and doesn't link two accounts", async () => {
    const [bob, cy] = [
      await person("bob", "shared@private-box.test"),
      await person("cyd", "shared@private-box.test"),
    ]
    const code = await ask("bob", "shared@private-box.test")
    const db = new pg.Client(server.databaseUrl)
    await db.connect()
    const { rows: tables } = await db.query<{ name: string }>(
      "select tablename as name from pg_tables where schemaname = 'public'",
    )
    let dump = ""
    for (const { name } of tables) {
      dump += JSON.stringify((await db.query(`select * from "${name}"`)).rows)
    }
    await db.end()
    expect(dump).toContain("bob")
    for (const secret of ["private-box", "shared@", code]) {
      expect(dump).not.toContain(secret)
      expect(server.logs.join("")).not.toContain(secret)
    }
    const [one, two] = [await row(bob.id), await row(cy.id)]
    expect(one.recoveryEmail).toMatch(/^[\w-]{43}$/)
    expect(one.recoveryEmail).not.toBe(two.recoveryEmail)
  })

  it("gets someone back in once, and signs everyone else out", async () => {
    const dee = await person("dee")
    const { id } = dee
    const code = await ask("dee", "DEE@private-box.test")
    const results = await Promise.allSettled([recover("dee", code), recover("dee", code)])
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    await until(async () => (await dee.call("GET", "/me")).status === 401, "the old device to go")
    await expect(browser().login("dee")).rejects.toThrow("Wrong username or password")
    await browser().client.login({ username: "dee", password: NEW }, "x")
    await expect(recover("dee", code)).rejects.toThrow("doesn't match")
    expect((await row(id)).recoveryEmail).not.toBeNull()
  })

  it("says the same whether or not the address is right, and sends nothing when it isn't", async () => {
    await person("eve")
    await browser().register("fin")
    const answers = []
    for (const [name, address] of [
      ["eve", "guess@private-box.test"],
      ["fin", "fin@private-box.test"],
      ["nobody", "x@private-box.test"],
      ["eve", "eve@private-box.test"],
    ]) {
      answers.push(
        await browser().call("POST", "/auth/recover/email/code", {
          username: name,
          email: address,
        }),
      )
    }
    for (const answer of answers) expect(answer).toEqual({ status: 200, body: { ok: true } })
    await until(() => sent.length > 0, "the one right answer")
    expect(sent.map((mail) => mail.to)).toEqual([["eve@private-box.test"]])
    for (const name of ["fin", "nobody"]) {
      await expect(recover(name, "12345678")).rejects.toThrow("doesn't match")
    }
  })

  it("stops after five wrong codes, and when a code is too old", async () => {
    const gus = await person("gus")
    let code = await ask("gus")
    for (let i = 0; i < 5; i++) await expect(recover("gus", other(code))).rejects.toThrow("match")
    await expect(recover("gus", code)).rejects.toThrow("doesn't match")
    sent = []
    code = await ask("gus")
    const { db } = server.ctx
    const codes = () =>
      db.select().from(schema.emailCodes).where(eq(schema.emailCodes.userId, gus.id))
    await db
      .update(schema.emailCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.emailCodes.userId, gus.id))
    await expect(recover("gus", code)).rejects.toThrow("too old")
    expect(await codes()).toHaveLength(1)
    await cleanUp(server.ctx)
    expect(await codes()).toEqual([])
  })

  it("isn't a way around two-step sign-in", async () => {
    const hal = await person("hal")
    const step = Math.floor(Date.now() / 30_000)
    await hal.client.turnOnTwoStep({
      password: PASSWORD,
      secret: SECRET,
      code: codeAt(SECRET, step),
    })
    const code = await ask("hal")
    await expect(recover("hal", code)).rejects.toMatchObject({ code: "code_needed" })
    await expect(browser().login("hal")).rejects.toMatchObject({ code: "code_needed" })
    const back = await recover("hal", code, codeAt(SECRET, step + 1))
    expect(back.client.me).toMatchObject({ twoStep: true, recoveryEmail: true })
  })

  it("stops working when it is removed, replaced, or a recovery code is used", async () => {
    const ida = await person("ida")
    const code = await ask("ida")
    await ida.client.api.addRecoveryEmail(PASSWORD, "new@private-box.test")
    await ida.client.confirmRecoveryEmail(codeIn(sent.at(-1)!.text))
    await expect(recover("ida", code)).rejects.toThrow("doesn't match")
    sent = []
    const second = await ask("ida", "new@private-box.test")
    await ida.client.removeRecoveryEmail(PASSWORD)
    expect(ida.client.me!.recoveryEmail).toBe(false)
    await expect(recover("ida", second)).rejects.toThrow("doesn't match")

    const joy = await person("joy")
    const { codes } = await joy.client.api.newRecoveryCodes(PASSWORD)
    const back = browser()
    await back.client.recover({ username: "joy", code: codes[0]!, newPassword: NEW }, "x")
    expect(back.client.me!.recoveryEmail).toBe(false)
  })

  it("isn't offered without a key", async () => {
    const plain = await startServer(settings())
    const kim = await browser(plain).register("kim")
    expect(kim.client.me!.recoveryEmail).toBeNull()
    await expect(kim.client.api.addRecoveryEmail(PASSWORD, "a@private-box.test")).rejects.toThrow(
      "doesn't do recovery by email",
    )
    await plain.stop()
  })
})
