import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Writable } from "node:stream"
import { APP_ORIGIN, SESSION_HEADER } from "@whispr/protocol"
import { MemoryStore, WhisprClient, type LocalMessage } from "@whispr/sdk"
import pg from "pg"
import { inject } from "vitest"
import { buildApp } from "../src/app.ts"
import { loadConfig } from "../src/config.ts"

export const ORIGIN = "https://whispr.test"
/** A documentation address, so any trace of it in storage can only have come from us. */
export const CLIENT_IP = "203.0.113.77"
export const PASSWORD = "correct horse battery"

export async function startServer(overrides: Record<string, string> = {}) {
  const name = `t_${randomUUID().replaceAll("-", "")}`
  const admin = new pg.Client(inject("adminUrl"))
  await admin.connect()
  await admin.query(`create database ${name}`)
  await admin.end()
  const url = new URL(inject("adminUrl"))
  url.pathname = `/${name}`
  const blobDir = await mkdtemp(join(tmpdir(), "whispr-blobs-"))
  const logs: string[] = []
  const config = loadConfig({
    DATABASE_URL: url.href,
    ORIGIN,
    PORT: "0",
    BLOB_DIR: blobDir,
    ROLES: "api,gateway",
    CLIENT_IP_HEADER: "x-client-ip",
    RATE_LIMIT_SCALE: "1000",
    ...(process.env.REDIS_URL && { REDIS_URL: process.env.REDIS_URL }),
    ...overrides,
  })
  const boot = () =>
    buildApp(
      config,
      new Writable({
        write(chunk: Buffer, _encoding, done) {
          logs.push(chunk.toString())
          done()
        },
      }),
    )
  let running = await boot()
  let address = await running.app.listen({ host: "127.0.0.1", port: 0 })
  const port = Number(new URL(address).port)
  return {
    get ctx() {
      return running.ctx
    },
    get app() {
      return running.app
    },
    get address() {
      return address
    },
    blobDir,
    logs,
    databaseUrl: url.href,
    async restart(downMs = 0) {
      await running.app.close()
      await new Promise((resolve) => setTimeout(resolve, downMs))
      running = await boot()
      address = await running.app.listen({ host: "127.0.0.1", port })
    },
    async stop() {
      await running.app.close()
      await rm(blobDir, { recursive: true, force: true })
    },
  }
}
export type TestServer = Awaited<ReturnType<typeof startServer>>

/** One independent browser: its own cookies, keys and storage. Records everything it transmits. */
export class Browser {
  readonly store = new MemoryStore()
  readonly client: WhisprClient
  readonly transmitted: string[] = []
  readonly problems: string[] = []
  readonly received: LocalMessage[] = []
  readonly #server: TestServer
  cookie = ""
  /** What an installed app holds instead of a cookie. */
  token = ""
  readonly origin: string

  constructor(server: TestServer, store?: MemoryStore, origin = ORIGIN) {
    this.#server = server
    this.origin = origin
    if (store) this.store = store
    this.client = new WhisprClient(
      {
        url: server.address,
        fetch: (input, init) => this.fetch(input as string, init),
        openSocket: (url) =>
          new WebSocket(url, {
            headers: { cookie: this.cookie, origin: this.origin },
            ...(this.origin === APP_ORIGIN && { protocols: ["whispr", this.token] }),
          } as never),
      },
      this.store,
    )
    this.client.on("problem", (message) => this.problems.push(message))
    this.client.on("incoming", ({ message }) => this.received.push(message))
  }

  fetch = async (input: string, init: RequestInit = {}) => {
    const { body } = init
    if (typeof body === "string") this.transmitted.push(body)
    else if (body instanceof Uint8Array) this.transmitted.push(Buffer.from(body).toString("latin1"))
    this.transmitted.push(input)
    const headers = new Headers(init.headers)
    if (this.cookie) headers.set("cookie", this.cookie)
    if (this.token) headers.set("authorization", `Bearer ${this.token}`)
    headers.set("origin", this.origin)
    headers.set("x-client-ip", CLIENT_IP)
    const response = await fetch(input, { ...init, headers })
    for (const value of response.headers.getSetCookie()) this.cookie = value.split(";")[0]!
    this.token = response.headers.get(SESSION_HEADER) ?? this.token
    return response
  }

  /** A raw call, for checking what the server allows without the client in the way. */
  async call(method: string, path: string, body?: unknown) {
    const response = await this.fetch(`${this.#server.address}/api/v1${path}`, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
    })
    const text = await response.text()
    return { status: response.status, body: text ? (JSON.parse(text) as never) : null }
  }

  async register(username: string) {
    await this.client.register(
      { username, displayName: username.toUpperCase(), password: PASSWORD },
      "Test browser",
    )
    await this.online()
    return this
  }
  async login(username: string) {
    await this.client.login({ username, password: PASSWORD }, "Second browser")
    await this.online()
    return this
  }
  online() {
    const ready = new Promise<void>((resolve) => {
      const off = this.client.on("connection", (state) => {
        if (state !== "online") return
        off()
        resolve()
      })
    })
    this.client.start()
    return ready.then(() => this.client.sync())
  }
  get id() {
    return this.client.me!.id
  }
  texts = async (conversationId: string) =>
    (await this.client.messages(conversationId))
      .filter((message) => message.kind !== "notice")
      .reverse()
      .map((message) => message.body)
  notices = async (conversationId: string) =>
    (await this.client.messages(conversationId)).flatMap((message) => message.notice ?? [])
  find = async (conversationId: string, body: string) =>
    (await this.client.messages(conversationId)).find((message) => message.body === body)
}

export async function until(check: () => unknown, what: string, ms = 12_000): Promise<void> {
  const deadline = Date.now() + ms
  let last: unknown
  while (Date.now() < deadline) {
    try {
      if (await check()) return
    } catch (error) {
      last = error
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for: ${what}`, { cause: last })
}

/** Two people who have accepted each other. */
export async function befriend(a: Browser, b: Browser) {
  const id = await a.client.open({ kind: "dm", userId: b.id })
  await until(() => b.client.conversations.get(id)?.ready, "the other side to join")
  await b.client.api.accept(id)
  return id
}
