import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto"
import { schema } from "@whispr/database"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { codeAt, stepOf } from "../src/two-step.ts"
import { cleanUp } from "../src/worker.ts"
import { APP_ORIGIN } from "@whispr/protocol"
import { Browser, ORIGIN, PASSWORD, startServer, type TestServer } from "./harness.ts"

const OLD = "https://old.whispr.test"
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
let server: TestServer
const open: Browser[] = []
const browser = (origin = ORIGIN) => {
  const made = new Browser(server, undefined, origin)
  open.push(made)
  return made
}
beforeAll(async () => {
  server = await startServer({ OLD_ORIGIN: OLD })
})
afterAll(async () => {
  for (const b of open) b.client.stop()
  await server.stop()
})
const userRow = async (id: string) =>
  (await server.ctx.db.select().from(schema.users).where(eq(schema.users.id, id)))[0]!

describe("codes", () => {
  it("match the published examples", () => {
    // RFC 6238, appendix B, last six digits.
    for (const [seconds, code] of [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
      [20000000000, "353130"],
    ] as const) {
      expect(codeAt(SECRET, Math.floor(seconds / 30))).toBe(code)
    }
  })
  it("count one step either way and no further", () => {
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["Date"] })
    const now = 60_000_000
    expect([-2, -1, 0, 1, 2].map((by) => stepOf(SECRET, codeAt(SECRET, now + by)))).toEqual([
      undefined,
      now - 1,
      now,
      now + 1,
      undefined,
    ])
    vi.useRealTimers()
  })
})

describe("two-step sign-in", () => {
  const step = () => Math.floor(Date.now() / 30_000)
  /** Lets the same minute be used again, which a real person would have to wait for. */
  const forget = (id: string) =>
    server.ctx.db.update(schema.users).set({ totpStep: null }).where(eq(schema.users.id, id))
  const login = (who: Browser, username: string, code?: string) =>
    who.client.login({ username, password: PASSWORD, ...(code && { code }) }, "Another browser")

  it("needs the password and a working code to turn on", async () => {
    const ann = await browser().register("ann")
    const code = codeAt(SECRET, step())
    await expect(
      ann.client.turnOnTwoStep({ password: "wrong", secret: SECRET, code }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      ann.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code: "000000" }),
    ).rejects.toMatchObject({ status: 400 })
    expect((await userRow(ann.id)).totpSecret).toBeNull()
    await ann.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code })
    expect(ann.client.me!.twoStep).toBe(true)
    expect((await ann.client.api.me()).twoStep).toBe(true)
  })

  it("asks for a code after the right password only, and takes each code once", async () => {
    const ben = await browser().register("ben")
    const setup = codeAt(SECRET, step())
    await ben.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code: setup })

    const other = browser()
    await expect(
      other.client.login({ username: "ben", password: "not it" }, "x"),
    ).rejects.toMatchObject({ code: "unauthorized" })
    await expect(login(other, "ben")).rejects.toMatchObject({ status: 401, code: "code_needed" })
    expect(other.cookie).toBe("")
    // The one from turning it on is spent too.
    await expect(login(other, "ben", setup)).rejects.toMatchObject({ code: "unauthorized" })

    await forget(ben.id)
    const code = codeAt(SECRET, step())
    const both = await Promise.allSettled([
      login(browser(), "ben", `${code.slice(0, 3)} ${code.slice(3)}`),
      login(browser(), "ben", code),
    ])
    expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"])
    expect(await ben.client.api.devices()).toHaveLength(2)
  })

  it("keeps the secret to itself", async () => {
    const cleo = await browser().register("cleo")
    const code = codeAt(SECRET, step())
    await cleo.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code })
    expect(JSON.stringify(await cleo.client.api.me())).not.toContain(SECRET)
    expect(server.logs.join("")).not.toContain(SECRET)
  })

  it("turns off with the password", async () => {
    const dee = await browser().register("dee")
    const code = codeAt(SECRET, step())
    await dee.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code })
    await expect(dee.client.turnOffTwoStep("wrong")).rejects.toMatchObject({ status: 403 })
    await dee.client.turnOffTwoStep(PASSWORD)
    await login(browser(), "dee")
  })

  it("can't be guessed at", async () => {
    const strict = await startServer({ RATE_LIMIT_SCALE: "1" })
    const eve = new Browser(strict)
    await eve.register("eve")
    const code = codeAt(SECRET, step())
    await eve.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code })
    const device = { ...(eve.transmitted.map(tryParse).find((body) => body?.device)?.device ?? {}) }
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      const body = { username: "eve", password: PASSWORD, code: String(i).padStart(6, "0"), device }
      statuses.push((await eve.call("POST", "/auth/login", body)).status)
    }
    eve.client.stop()
    await strict.stop()
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429])
  })
})
const tryParse = (text: string) => {
  try {
    return JSON.parse(text) as { device?: object } | null
  } catch {
    return null
  }
}

/** What a phone or security key does, with every lie a dishonest one could tell. */
class Authenticator {
  readonly #keys = generateKeyPairSync("ec", { namedCurve: "P-256" })
  // As long as the ones from real security keys can get.
  readonly id = randomBytes(120).toString("base64url")
  counter = 0

  #data(origin: string, type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  }
  #authData(site: string, flags: number, extra: Uint8Array = Buffer.alloc(0)) {
    const counter = Buffer.alloc(4)
    counter.writeUInt32BE(this.counter)
    const hash = createHash("sha256").update(site).digest()
    return Buffer.concat([hash, Buffer.of(flags), counter, extra])
  }
  create(challenge: string, { origin = ORIGIN, verified = true } = {}) {
    const { x, y } = this.#keys.publicKey.export({ format: "jwk" })
    const raw = Buffer.from(this.id, "base64url")
    const cose = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(x!, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(y!, "base64url"),
    ])
    const data = Buffer.concat([Buffer.alloc(16), Buffer.of(0, raw.length), raw, cose])
    const authData = this.#authData(new URL(origin).hostname, verified ? 0x45 : 0x41, data)
    // A CBOR map: fmt "none", an empty attStmt, and authData with its length in two bytes.
    const attestation = Buffer.concat([
      Buffer.from("a363666d74646e6f6e656761747453746d74a068617574684461746159", "hex"),
      Buffer.of(authData.length >> 8, authData.length & 255),
      authData,
    ])
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key" as const,
      response: {
        clientDataJSON: this.#data(origin, "webauthn.create", challenge).toString("base64url"),
        attestationObject: attestation.toString("base64url"),
      },
    }
  }
  get(challenge: string, { origin = ORIGIN, verified = true, id = this.id } = {}) {
    this.counter++
    const data = this.#data(origin, "webauthn.get", challenge)
    const authData = this.#authData(new URL(origin).hostname, verified ? 0x05 : 0x01)
    const digest = createHash("sha256").update(data).digest()
    const signature = sign("sha256", Buffer.concat([authData, digest]), this.#keys.privateKey)
    return {
      id,
      rawId: id,
      type: "public-key" as const,
      response: {
        clientDataJSON: data.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: signature.toString("base64url"),
      },
    }
  }
}

describe("passkeys", () => {
  async function add(who: Browser, key = new Authenticator(), origin = ORIGIN) {
    const { challenge } = await who.client.api.passkeyOptions(PASSWORD)
    await who.client.api.addPasskey({
      name: "Test key",
      passkey: key.create(challenge, { origin }),
    })
    return key
  }
  const challengeFor = async (who: Browser) =>
    (await who.client.api.passkeyLoginOptions()).challenge

  it("sign in without a password or a code, as a device that still needs approval", async () => {
    const fay = await browser().register("fay")
    const code = codeAt(SECRET, Math.floor(Date.now() / 30_000))
    await fay.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code })
    const key = await add(fay)
    expect(await fay.client.api.passkeys()).toMatchObject([
      { name: "Test key", site: "whispr.test" },
    ])
    const other = browser()
    await other.client.passkeyLogin(key.get(await challengeFor(other)), "Passkey browser")
    expect(other.client.me).toMatchObject({ username: "fay", deviceApproved: false })
    expect((await other.call("GET", "/me/passkeys")).status).toBe(403)
  })

  it("need the password to add, and only work for the account that asked", async () => {
    const [gus, hal] = [await browser().register("gus"), await browser().register("hal")]
    await expect(gus.client.api.passkeyOptions("wrong")).rejects.toMatchObject({ status: 403 })
    const { challenge } = await gus.client.api.passkeyOptions(PASSWORD)
    const passkey = new Authenticator().create(challenge)
    await expect(hal.client.api.addPasskey({ name: "x", passkey })).rejects.toMatchObject({
      status: 400,
    })
    // A sign-in challenge, which anyone can get, is no use for adding one.
    const free = new Authenticator().create(await challengeFor(gus))
    await expect(gus.client.api.addPasskey({ name: "x", passkey: free })).rejects.toMatchObject({
      status: 400,
    })
    expect(await gus.client.api.passkeys()).toEqual([])
    expect(await hal.client.api.passkeys()).toEqual([])
  })

  it("refuse replays, other sites, other keys and an unchecked person", async () => {
    const ida = await browser().register("ida")
    const key = await add(ida)
    const other = browser()
    const attempt = (passkey: ReturnType<Authenticator["get"]>) =>
      other.client.passkeyLogin(passkey, "x").then(
        () => "in",
        (error: { status: number }) => error.status,
      )
    const evil = { origin: "https://whispr.test.evil.example" }
    expect(await attempt(key.get(await challengeFor(other), evil))).toBe(401)
    expect(await attempt(key.get(await challengeFor(other), { verified: false }))).toBe(401)
    expect(await attempt(new Authenticator().get(await challengeFor(other), { id: key.id }))).toBe(
      401,
    )
    expect(await attempt(new Authenticator().get(await challengeFor(other)))).toBe(401)
    expect(await attempt(key.get(randomBytes(32).toString("base64url")))).toBe(401)
    const { challenge } = await ida.client.api.passkeyOptions(PASSWORD)
    expect(await attempt(key.get(challenge))).toBe(401)

    const good = key.get(await challengeFor(other))
    expect(await attempt(good)).toBe("in")
    expect(await attempt(good)).toBe(401)
    // A copied key gives itself away by counting from where it was copied.
    key.counter = 0
    expect(await attempt(key.get(await challengeFor(other)))).toBe(401)
  })

  it("expire when nobody finishes", async () => {
    const jo = await browser().register("joe")
    const key = await add(jo)
    const challenge = await challengeFor(jo)
    await server.ctx.db.update(schema.passkeyChallenges).set({ expiresAt: new Date(0) })
    await expect(browser().client.passkeyLogin(key.get(challenge), "x")).rejects.toMatchObject({
      status: 401,
    })
    await cleanUp(server.ctx)
    expect(await server.ctx.db.select().from(schema.passkeyChallenges)).toEqual([])
  })

  it("belong to the address they were made on, and not to the apps", async () => {
    const kim = await browser(OLD).register("kim")
    const key = await add(kim, new Authenticator(), OLD)
    expect(await kim.client.api.passkeys()).toMatchObject([{ site: "old.whispr.test" }])
    const same = browser(OLD)
    await same.client.passkeyLogin(key.get(await challengeFor(same), { origin: OLD }), "x")
    const moved = browser()
    await expect(
      moved.client.passkeyLogin(key.get(await challengeFor(moved), { origin: OLD }), "x"),
    ).rejects.toMatchObject({ status: 401 })
    await expect(challengeFor(browser(APP_ORIGIN))).rejects.toMatchObject({ status: 400 })
  })

  it("can be removed by their owner only, and let no suspended person in", async () => {
    const [lee, max] = [await browser().register("lee"), await browser().register("max")]
    const key = await add(lee)
    const [saved] = await lee.client.api.passkeys()
    await expect(max.client.api.removePasskey(saved!.id)).rejects.toMatchObject({ status: 404 })
    const suspend = (suspendedAt: Date | null) =>
      server.ctx.db.update(schema.users).set({ suspendedAt }).where(eq(schema.users.id, lee.id))
    await suspend(new Date())
    await expect(
      browser().client.passkeyLogin(key.get(await challengeFor(max)), "x"),
    ).rejects.toMatchObject({ code: "account_suspended" })
    await suspend(null)
    await lee.client.api.removePasskey(saved!.id)
    await expect(
      browser().client.passkeyLogin(key.get(await challengeFor(max)), "x"),
    ).rejects.toMatchObject({ status: 401 })
  })

  it("go, with two-step sign-in, when a recovery code is used", async () => {
    const ned = browser()
    const { recoveryCodes } = await ned.client.register(
      { username: "ned", displayName: "Ned", password: PASSWORD },
      "First",
    )
    const code = codeAt(SECRET, Math.floor(Date.now() / 30_000))
    await ned.client.turnOnTwoStep({ password: PASSWORD, secret: SECRET, code })
    const key = await add(ned)
    const back = browser()
    await back.client.recover(
      { username: "ned", code: recoveryCodes![0]!, newPassword: "another long password" },
      "New phone",
    )
    expect(back.client.me).toMatchObject({ twoStep: false, deviceApproved: true })
    expect(await back.client.api.passkeys()).toEqual([])
    await expect(
      browser().client.passkeyLogin(key.get(await challengeFor(back)), "x"),
    ).rejects.toMatchObject({ status: 401 })
  })
})
