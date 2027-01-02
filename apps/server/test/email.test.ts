import { randomUUID } from "node:crypto"
import { createSocket } from "node:dgram"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { schema } from "@whispr/database"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
// @ts-expect-error Plain JavaScript, so that it can be pasted into Cloudflare as it is.
import handler from "../../../infrastructure/mail/worker.js"
import { Browser, ORIGIN, startServer, until, type TestServer } from "./harness.ts"

const worker = handler as { fetch: (request: Request, env: object) => Promise<Response> }
const DOMAIN = "mail.test"
const SECRET = "s".repeat(40)
const MAIL_ORIGIN = "https://mail.whispr.test"

interface Sent {
  from: { email: string; name: string }
  to: string[]
  subject: string
  text: string
  html?: string
  attachments: { filename: string; content: string }[]
  headers: Record<string, string>
}
/** What Cloudflare was asked to send, through the real Worker. */
let sent: Sent[] = []
let failure: string | undefined
const env = {
  MAIL_SECRET: SECRET,
  EMAIL: {
    send: (email: Sent) => {
      if (failure) return Promise.reject(Object.assign(new Error("no"), { code: failure }))
      sent.push(email)
      return Promise.resolve({ messageId: `id-${sent.length}@sender.test` })
    },
  },
}
const cloudflare = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on("data", (chunk: Buffer) => chunks.push(chunk))
  request.on("end", () => {
    const { authorization = "" } = request.headers
    const body = Buffer.concat(chunks)
    void worker
      .fetch(
        new Request("http://worker.test", { method: "POST", headers: { authorization }, body }),
        env,
      )
      .then(async (answer) => response.writeHead(answer.status).end(await answer.text()))
  })
})

/** What each domain answers. Anything else doesn't exist. */
const ZONE: Record<string, { mx?: string; a?: true; fails?: true }> = {
  "example.org": { mx: "mx" },
  "only-a.test": { a: true },
  "no-mail.test": { mx: "" },
  "nothing.test": {},
  "broken.test": { fails: true },
}
const dns = createSocket("udp4")
dns.on("message", (query, { port, address }) => {
  const labels: string[] = []
  let at = 12
  for (; query[at]; at += query[at]! + 1) {
    labels.push(query.subarray(at + 1, at + 1 + query[at]!).toString())
  }
  const type = query.readUInt16BE(at + 1)
  const zone = ZONE[labels.join(".").toLowerCase()]
  const name = (text: string) =>
    Buffer.concat([
      text ? Buffer.from([text.length, ...Buffer.from(text)]) : Buffer.alloc(0),
      Buffer.from([0]),
    ])
  const data =
    type === 15 && zone?.mx !== undefined
      ? Buffer.concat([Buffer.from([0, 0]), name(zone.mx)])
      : type === 1 && zone?.a
        ? Buffer.from([192, 0, 2, 1])
        : undefined
  const head = Buffer.from(query.subarray(0, 12))
  head.writeUInt16BE(0x8180 | (zone?.fails ? 2 : zone ? 0 : 3), 2)
  head.writeUInt16BE(data ? 1 : 0, 6)
  head.writeUInt32BE(0, 8)
  const answer = data && Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 0, 0, data.length, ...data])
  const parts = [head, query.subarray(12, at + 5), ...(answer ? [answer] : [])]
  dns.send(Buffer.concat(parts), port, address)
})

let server: TestServer
const open: Browser[] = []
const browser = (origin = ORIGIN) => {
  const made = new Browser(server, undefined, origin)
  open.push(made)
  return made
}
const badge = (b: Browser, verified: boolean) =>
  server.ctx.db.update(schema.users).set({ verified }).where(eq(schema.users.id, b.id))
async function member(name: string) {
  const made = await browser().register(name)
  await badge(made, true)
  await made.client.setMailAddress(true)
  return made
}
const mails = (b: Browser) => [...b.client.mail.all.values()].sort((x, y) => x.at - y.at)
const email = (to: string[], more = {}) => ({
  id: randomUUID() as string,
  to,
  subject: "Hello",
  text: "text",
  files: [],
  ...more,
})
const arrive = async (to: string, raw: string) =>
  (
    await fetch(`${server.address}/mail/outside`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
        "x-mail-to": `${to}@${DOMAIN}`,
        "content-type": "message/rfc822",
      },
      body: raw,
    })
  ).status

beforeAll(async () => {
  await new Promise<void>((resolve) => cloudflare.listen(0, "127.0.0.1", resolve))
  dns.bind(0, "127.0.0.1")
  await once(dns, "listening")
  server = await startServer({
    MAIL_DNS: `127.0.0.1:${dns.address().port}`,
    MAIL_DOMAIN: DOMAIN,
    MAIL_SECRET: SECRET,
    MAIL_SEND_URL: `http://127.0.0.1:${(cloudflare.address() as AddressInfo).port}`,
    MAIL_ORIGIN,
  })
})
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
  cloudflare.close()
  dns.close()
})
beforeEach(() => {
  sent = []
  failure = undefined
})

describe("who has Whispr Mail", () => {
  it("is for verified accounts only, in every direction", async () => {
    const ann = await member("ann")
    const plain = await browser().register("plain")
    const key = { deviceId: randomUUID(), sealedKey: "AAAA" }

    await expect(plain.client.setMailAddress(true)).rejects.toThrow("verified")
    await expect(plain.client.mail.sendEmail(email(["a@example.org"]))).rejects.toThrow("verified")
    await expect(plain.client.mail.send({ ...email([]), to: [ann.client.me!] })).rejects.toThrow(
      "verified",
    )
    await expect(ann.client.mail.send({ ...email([]), to: [plain.client.me!] })).rejects.toThrow(
      "PLAIN doesn't have Whispr Mail",
    )
    // Without the client in the way.
    const envelope = Buffer.from(JSON.stringify({ id: randomUUID(), to: [ann.id], keys: [key] }))
    const length = Buffer.alloc(4)
    length.writeUInt32LE(envelope.length)
    const raw = await plain.fetch(`${server.address}/api/v1/mail`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: Buffer.concat([length, envelope, Buffer.from("x")]),
    })
    expect(raw.status).toBe(403)
    expect(sent).toEqual([])
  })

  it("stops with the badge, and comes back with it", async () => {
    const bea = await member("bea")
    expect(await arrive("bea", "Subject: one\r\n\r\nhi")).toBe(200)
    await badge(bea, false)
    expect(await arrive("bea", "Subject: two\r\n\r\nhi")).toBe(404)
    await expect(bea.client.mail.sendEmail(email(["a@example.org"]))).rejects.toThrow("verified")
    // What already arrived stays readable.
    await until(() => mails(bea).length === 1, "the first mail")
    await badge(bea, true)
    expect(await arrive("bea", "Subject: three\r\n\r\nhi")).toBe(200)
  })
})

describe("email to the outside", () => {
  it("goes out from my address with its files, and my other device gets a copy", async () => {
    const cat = await member("cat")
    const second = await browser(MAIL_ORIGIN).login("cat")
    await cat.client.api.approveDevice(second.client.me!.deviceId)
    await until(() => second.client.me!.deviceApproved, "approval")
    await second.client.sync()

    const files = [{ name: "a.txt", mime: "text/plain", data: new TextEncoder().encode("abc") }]
    const mail = email(["friend@example.org"], { subject: "secret-subject", files })
    await cat.client.mail.sendEmail(mail)
    expect(sent).toEqual([
      {
        from: { email: `cat@${DOMAIN}`, name: "CAT" },
        to: ["friend@example.org"],
        subject: "secret-subject",
        text: "text",
        attachments: [
          { filename: "a.txt", content: "YWJj", type: "text/plain", disposition: "attachment" },
        ],
        headers: {},
      },
    ])
    await until(() => mails(second).length === 1, "the copy")
    const [copy] = mails(second)
    expect(copy).toMatchObject({ id: mail.id, mine: true, outside: true, read: true })
    expect(copy!.to).toEqual([{ name: "", address: "friend@example.org" }])
    expect(new TextDecoder().decode(await second.client.mail.openFile(copy!.files[0]!.id))).toBe(
      "abc",
    )
    expect(server.logs.join("")).not.toMatch(/secret-subject|example\.org/)

    // An answer finds the thread on both, and is answered with the headers other services need.
    const raw = `From: Friend <friend@example.org>\r\nMessage-ID: <r1@example.org>\r\nIn-Reply-To: <id-1@sender.test>\r\nSubject: Re: secret-subject\r\n\r\nthanks`
    expect(await arrive("cat", raw)).toBe(200)
    for (const b of [cat, second]) {
      await until(() => mails(b).length === 2, "the answer")
      expect(new Set(mails(b).map(({ thread }) => thread))).toEqual(new Set([mail.id]))
    }
    await second.client.mail.sendEmail(email(["friend@example.org"], { thread: mail.id }))
    expect(sent[1]!.headers).toEqual({
      "In-Reply-To": "<r1@example.org>",
      References: "<id-1@sender.test> <r1@example.org>",
    })
    await until(() => mails(cat).length === 3, "the copy on the first device")
  })

  it("threads an answer whose ids were replaced on the way, but only from who I wrote to", async () => {
    const dan = await member("dan")
    await dan.client.mail.sendEmail(email(["Friend@example.org"], { subject: "Lunch" }))
    const answer = (from: string, subject: string) =>
      arrive("dan", `From: ${from}\r\nIn-Reply-To: <other@x.test>\r\nSubject: ${subject}\r\n\r\nok`)
    await answer("friend@example.org", "RE: Lunch")
    await answer("stranger@example.org", "Re: Lunch")
    await answer("friend@example.org", "Lunch")
    await until(() => mails(dan).length === 4, "three mails")
    const [first, ...rest] = mails(dan)
    expect(rest.filter((mail) => mail.thread === first!.thread).map((m) => m.subject)).toEqual([
      "RE: Lunch",
    ])
  })

  it("is sent once, however often it is asked", async () => {
    const eve = await member("eve")
    for (const round of [1, 2, 3, 4, 5]) {
      const body = { ...email(["a@example.org"]), answers: [] }
      const ask = () => eve.call("POST", "/mail/email", body)
      const answers = await Promise.all(Array.from({ length: 8 }, ask))
      expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([200]))
      await ask()
      expect(sent).toHaveLength(round)
    }
  })

  it("explains a refusal, keeps nothing, and can be tried again", async () => {
    const fay = await member("fay")
    const mail = email(["a@example.org"])
    for (const [code, text] of [
      ["E_RECIPIENT_PLAN_RESTRICTED", "can't write to that address yet"],
      ["E_DAILY_LIMIT_EXCEEDED", "all the email it can today"],
      ["E_ANYTHING", "refused this"],
    ] as const) {
      failure = code
      await expect(fay.client.mail.sendEmail(mail)).rejects.toThrow(text)
    }
    expect(mails(fay)).toEqual([])
    failure = undefined
    await fay.client.mail.sendEmail(mail)
    expect(mails(fay)).toHaveLength(1)
  })

  it("refuses what it must not pass on", async () => {
    const gus = await member("gus")
    const call = (more: object) =>
      gus.call("POST", "/mail/email", { ...email(["a@example.org"]), answers: [], ...more })
    expect((await call({ to: ["not an address"] })).status).toBe(400)
    expect((await call({ to: [`fay@${DOMAIN.toUpperCase()}`] })).status).toBe(400)
    expect((await call({ to: ["a@example.org\r\nBcc: b@example.org"] })).status).toBe(400)
    expect((await call({ answers: ["<a@b>\r\nBcc: c@example.org"] })).status).toBe(400)
    await gus.client.setMailAddress(false)
    expect((await call({})).status).toBe(409)
    expect(sent).toEqual([])
    await gus.client.setMailAddress(true)
    await call({ subject: "one\r\nBcc: c@example.org" })
    expect(sent[0]!.subject).toBe("one Bcc: c@example.org")
  })

  it("sends nothing when a domain can't get email, and says which", async () => {
    const ivy = await member("ivy")
    const to = (...addresses: string[]) => ivy.client.mail.sendEmail(email(addresses))
    await expect(to("a@example.org", "b@gmail.con")).rejects.toThrow(
      "There's no gmail.con, so b@gmail.con can't get email",
    )
    await expect(to("a@no-mail.test")).rejects.toThrow("no-mail.test doesn't take email")
    await expect(to("a@nothing.test")).rejects.toThrow("nothing.test doesn't take email")
    expect(sent).toEqual([])
    expect(mails(ivy)).toEqual([])
    await to("a@only-a.test")
    // No answer says nothing about the address.
    await to("a@broken.test")
    expect(sent).toHaveLength(2)
  })

  it("sends HTML with its text, and my other device gets both", async () => {
    const joe = await member("joe")
    const second = await browser(MAIL_ORIGIN).login("joe")
    await joe.client.api.approveDevice(second.client.me!.deviceId)
    await until(() => second.client.me!.deviceApproved, "approval")
    await second.client.sync()
    const html = '<h1 style="color:red">Hi</h1>'
    await joe.client.mail.sendEmail(email(["a@example.org"], { text: "Hi", html }))
    expect(sent[0]).toMatchObject({ text: "Hi", html })
    await until(() => mails(second).length === 1, "the copy")
    expect(mails(second)[0]).toMatchObject({ text: "Hi", html })
    await joe.client.mail.sendEmail(email(["a@example.org"]))
    expect(sent[1]).not.toHaveProperty("html")
  })

  it("has a daily limit for each person", async () => {
    const hal = await member("hal")
    const { limiter } = server.ctx
    for (let i = 0; i < 49_999; i++) limiter.hit("mail-email", hal.id, 50, 86_400)
    await hal.client.mail.sendEmail(email(["a@example.org"]))
    await expect(hal.client.mail.sendEmail(email(["a@example.org"]))).rejects.toThrow()
    expect(sent).toHaveLength(1)
  })

  it("only takes email to send from the server", async () => {
    const ask = (authorization: string, more = {}) =>
      worker.fetch(
        new Request("http://w.test", { method: "POST", headers: { authorization }, body: "{}" }),
        { ...env, ...more },
      )
    expect((await ask("Bearer wrong")).status).toBe(401)
    expect((await ask("Bearer undefined", { MAIL_SECRET: undefined })).status).toBe(401)
    expect(sent).toEqual([])
  })
})

describe("the mail address", () => {
  it("is trusted, and shares passkeys with the main one", async () => {
    const options = async (origin: string) => {
      const answer = await browser(origin).call("POST", "/auth/passkey/options")
      return [answer.status, (answer.body as { rpId?: string } | null)?.rpId]
    }
    expect(await options(MAIL_ORIGIN)).toEqual([200, "whispr.test"])
    expect(await options(ORIGIN)).toEqual([200, "whispr.test"])
    expect((await options("https://evil.whispr.test"))[0]).toBe(403)
  })
})
