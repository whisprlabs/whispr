import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { SMTPServer, type SMTPServerEnvelope } from "smtp-server"
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest"
import { loadConfig } from "../src/config.ts"
import { sendEmail } from "../src/email.ts"

const USER = "whispr@mail.test"
const PASSWORD = "p@ss/w:rd"
let sent: { envelope: SMTPServerEnvelope; raw: string }[] = []
/** Answers that the mail server gives instead of accepting. */
let refuse: { rcpt?: Record<string, number>; data?: number } = {}
const no = (responseCode: number) => Object.assign(new Error("no"), { responseCode })

// Comes with a certificate for tests, which nothing trusts.
const mailServer = new SMTPServer({
  secure: true,
  onAuth: ({ username, password }, _session, done) =>
    username === USER && password === PASSWORD ? done(null, { user: USER }) : done(no(535)),
  onRcptTo: ({ address }, _session, done) => {
    const code = refuse.rcpt?.[address]
    done(code ? no(code) : null)
  },
  onData: (stream, session, done) => {
    let raw = ""
    stream.on("data", (chunk: Buffer) => (raw += chunk.toString()))
    stream.on("end", () => {
      if (refuse.data) return done(no(refuse.data))
      sent.push({ envelope: session.envelope, raw })
      done()
    })
  },
})
mailServer.on("error", () => {})

const config = (password = PASSWORD, options = "?tls.rejectUnauthorized=false") => {
  const { port } = mailServer.server.address() as AddressInfo
  const login = `${encodeURIComponent(USER)}:${encodeURIComponent(password)}`
  return loadConfig({
    DATABASE_URL: "postgres://localhost/none",
    ORIGIN: "https://whispr.test",
    BLOB_DIR: "none",
    MAIL_DOMAIN: "mail.test",
    MAIL_SECRET: "s".repeat(40),
    MAIL_SEND_URL: `smtps://${login}@127.0.0.1:${port}${options}`,
  })
}
const email = (more = {}) => ({
  from: { email: "cat@mail.test", name: 'Cat, "the" <x@evil.test>' },
  to: ["a@example.org"],
  subject: "Hello",
  text: "text",
  attachments: [],
  headers: {},
  ...more,
})

beforeAll(async () => {
  mailServer.listen(0, "127.0.0.1")
  await once(mailServer.server, "listening")
})
afterAll(() => new Promise<void>((resolve) => mailServer.close(resolve)))
beforeEach(() => {
  sent = []
  refuse = {}
})

it("signs in and sends it as the person, with files and threads", async () => {
  const id = await sendEmail(
    config(),
    email({
      to: ["a@example.org", "b@example.org"],
      attachments: [
        { content: "YWJj", filename: "a.txt", type: "text/plain", disposition: "attachment" },
      ],
      headers: {
        "In-Reply-To": "<r1@example.org>",
        References: "<r0@example.org> <r1@example.org>",
      },
    }),
  )
  const [{ envelope, raw }] = sent as [(typeof sent)[0]]
  expect(envelope.mailFrom).toMatchObject({ address: "cat@mail.test" })
  expect(envelope.rcptTo.map(({ address }) => address)).toEqual(["a@example.org", "b@example.org"])
  expect(id).toMatch(/^<[^<>\s]+@mail\.test>$/)
  expect(raw).toContain(`Message-ID: ${id}`)
  expect(raw).toMatch(/^From: .*<cat@mail\.test>\r$/m)
  expect(raw).toContain("In-Reply-To: <r1@example.org>")
  expect(raw).toContain("References: <r0@example.org> <r1@example.org>")
  expect(raw).toContain("filename=a.txt")
  expect(raw).toContain("YWJj")
  expect(raw).not.toMatch(/X-Mailer|nodemailer/i)
})

it("explains a refusal", async () => {
  const send = (more = {}) => sendEmail(config(), email(more))
  refuse = { rcpt: { "a@example.org": 550 } }
  await expect(send()).rejects.toThrow("refused to write to that address")
  refuse = { rcpt: { "a@example.org": 451 } }
  await expect(send()).rejects.toThrow("Try again later")
  refuse = { data: 552 }
  await expect(send()).rejects.toThrow("too large")
  refuse = { data: 554 }
  await expect(send()).rejects.toThrow("refused this")
  expect(sent).toEqual([])
})

it("says who didn't get it when only some were refused", async () => {
  refuse = { rcpt: { "b@example.org": 550 } }
  await expect(
    sendEmail(config(), email({ to: ["a@example.org", "b@example.org"] })),
  ).rejects.toThrow("sent to everyone except b@example.org")
  expect(sent).toHaveLength(1)
})

it("sends nothing with a wrong password, or to a server it can't be sure of", async () => {
  await expect(sendEmail(config("wrong"), email())).rejects.toThrow("refused this")
  await expect(sendEmail(config(PASSWORD, ""), email())).rejects.toThrow("didn't answer")
  expect(sent).toEqual([])
})
