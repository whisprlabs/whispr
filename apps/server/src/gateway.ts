import { schema } from "@whispr/database"
import {
  PROTOCOL_VERSION,
  clientEvent,
  closeCodes,
  type ClientEvent,
  type ServerEvent,
} from "@whispr/protocol"
import { and, eq } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import type { WebSocket } from "ws"
import type { Auth, Context } from "./context.ts"
import { acknowledge } from "./delivery.ts"
import { privacyOf } from "./people.ts"
import { memberIds } from "./roster.ts"
import type { BusEvent } from "./shared-state.ts"

const { contacts, devices, users } = schema
const HEARTBEAT_MS = 25_000
const MAX_BUFFERED = 1_000_000
const EVENTS_PER_SECOND = 20

export class Gateway {
  readonly #ctx: Context
  readonly #sockets = new Map<WebSocket, Auth>()
  #draining = false

  constructor(ctx: Context) {
    this.#ctx = ctx
  }

  get size() {
    return this.#sockets.size
  }

  register(app: FastifyInstance) {
    app.get("/ws", { websocket: true }, (socket, request) => {
      const { auth } = request
      if (!auth || this.#draining) {
        socket.close(auth ? closeCodes.restarting : closeCodes.unauthorized)
        return
      }
      this.#attach(socket, { ...auth })
    })
  }

  /** Clients are told to reconnect elsewhere, and only then does the process stop. */
  drain() {
    this.#draining = true
    for (const socket of this.#sockets.keys()) socket.close(closeCodes.restarting, "restarting")
  }

  #send(socket: WebSocket, event: ServerEvent) {
    if (socket.readyState !== socket.OPEN) return
    // A reader this far behind is cheaper to resync than to buffer for.
    if (socket.bufferedAmount > MAX_BUFFERED) return socket.close(closeCodes.tooSlow, "too slow")
    socket.send(JSON.stringify(event))
  }

  #attach(socket: WebSocket, auth: Auth) {
    let greeted = false
    let alive = true
    let budget = EVENTS_PER_SECOND
    let unsubscribe: (() => void) | undefined
    let queue = Promise.resolve()

    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate()
      alive = false
      socket.ping()
      if (!auth.approved) return
      this.#ctx.state.setOnline(auth.userId, true).catch((error: Error) => {
        console.error("presence:", error.message)
      })
    }, HEARTBEAT_MS)
    const refill = setInterval(() => (budget = EVENTS_PER_SECOND), 1000)

    const deliver = (event: BusEvent) => {
      if (event.t === "revoked") {
        if (event.deviceId === auth.deviceId) socket.close(closeCodes.unauthorized, "revoked")
        return
      }
      if (event.t === "account" && !auth.approved) {
        this.#refreshApproval(auth).then(
          () => this.#send(socket, event),
          () => socket.close(1011, "internal error"),
        )
        return
      }
      if (auth.approved || event.t === "account") this.#send(socket, event)
    }

    const hello = async (event: ClientEvent) => {
      if (event.t !== "hello" || event.v !== PROTOCOL_VERSION) {
        socket.close(closeCodes.unsupportedVersion, "unsupported protocol version")
        return
      }
      greeted = true
      unsubscribe = await this.#ctx.state.subscribe(auth.userId, deliver)
      if (socket.readyState !== socket.OPEN) return unsubscribe()
      this.#sockets.set(socket, auth)
      // Subscribed before `ready`, so nothing falls between the client's sync and its first event.
      this.#send(socket, { t: "ready", v: PROTOCOL_VERSION, heartbeatMs: HEARTBEAT_MS })
      if (auth.approved) await this.#presence(auth.userId, true)
    }

    socket.on("pong", () => (alive = true))
    socket.on("error", () => socket.terminate())
    socket.on("message", (data: Buffer) => {
      alive = true
      if (--budget < 0) return socket.close(closeCodes.rateLimited, "slow down")
      let parsed
      try {
        parsed = clientEvent.safeParse(JSON.parse(data.toString("utf8")))
      } catch {
        return socket.close(1007, "invalid json")
      }
      if (!parsed.success) return socket.close(1008, "invalid event")
      const event = parsed.data
      queue = queue
        .then(() => (greeted ? this.#handle(socket, auth, event) : hello(event)))
        .catch((error: Error) => {
          console.error("gateway:", error.message)
          socket.close(1011, "internal error")
        })
    })
    socket.on("close", () => {
      clearInterval(heartbeat)
      clearInterval(refill)
      unsubscribe?.()
      this.#sockets.delete(socket)
      const elsewhere = [...this.#sockets.values()].some((other) => other.userId === auth.userId)
      if (auth.approved && greeted && !elsewhere) {
        this.#presence(auth.userId, false).catch(() => undefined)
      }
    })
  }

  async #handle(socket: WebSocket, auth: Auth, event: ClientEvent) {
    if (event.t === "ping") return this.#send(socket, { t: "pong" })
    if (!auth.approved || event.t === "hello") return
    // The socket carries no claim about who may see what: membership is looked up every time.
    if (event.t === "ack") return acknowledge(this.#ctx, auth, event.conversationId, event.seq)
    const people = await memberIds(this.#ctx.db, event.conversationId)
    if (!people.includes(auth.userId)) return
    const [user] = await this.#ctx.db.select().from(users).where(eq(users.id, auth.userId))
    if (!user || !privacyOf(user).typing) return
    this.#ctx.state.publish(
      people.filter((id) => id !== auth.userId),
      { t: "typing", conversationId: event.conversationId, userId: auth.userId },
    )
  }

  async #refreshApproval(auth: Auth) {
    const [device] = await this.#ctx.db.select().from(devices).where(eq(devices.id, auth.deviceId))
    auth.approved = device?.approvedAt != null && device.revokedAt === null
  }

  async #presence(userId: string, online: boolean) {
    const { db, state } = this.#ctx
    await state.setOnline(userId, online)
    const [user] = await db.select().from(users).where(eq(users.id, userId))
    if (!user || privacyOf(user).presence !== "contacts") return
    const audience = await db
      .select({ id: contacts.contactId })
      .from(contacts)
      .where(and(eq(contacts.userId, userId)))
    state.publish(
      audience.map((row) => row.id),
      { t: "presence", userId, online },
    )
  }
}
