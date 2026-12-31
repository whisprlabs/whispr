import { PROTOCOL_VERSION, closeCodes, type ClientEvent, type ServerEvent } from "@whispr/protocol"
import type { Api } from "./api.ts"

const MAX_DELAY = 30_000

export interface SocketHandlers {
  onEvent: (event: ServerEvent) => void
  onState: (state: "connecting" | "online" | "offline") => void
  onRejected: () => void
}

/** Keeps one socket open, backing off with jitter so a restart does not cause a stampede. */
export class LiveSocket {
  readonly #api: Api
  readonly #handlers: SocketHandlers
  #socket: WebSocket | undefined
  #attempt = 0
  #timer: ReturnType<typeof setTimeout> | undefined
  #heartbeat: ReturnType<typeof setInterval> | undefined
  #stopped = true

  constructor(api: Api, handlers: SocketHandlers) {
    this.#api = api
    this.#handlers = handlers
  }

  start() {
    if (!this.#stopped) return
    this.#stopped = false
    this.#open()
  }

  stop() {
    this.#stopped = true
    clearTimeout(this.#timer)
    clearInterval(this.#heartbeat)
    this.#socket?.close()
    this.#socket = undefined
  }

  /** Skips the wait, for when the browser says the network is back. */
  retryNow() {
    if (this.#stopped || this.#socket) return
    clearTimeout(this.#timer)
    this.#open()
  }

  send(event: ClientEvent) {
    if (this.#socket?.readyState === 1) this.#socket.send(JSON.stringify(event))
  }

  #open() {
    this.#handlers.onState("connecting")
    const socket = this.#api.openSocket()
    this.#socket = socket
    let lastHeard = Date.now()
    socket.onopen = () => this.send({ t: "hello", v: PROTOCOL_VERSION })
    socket.onmessage = ({ data }) => {
      lastHeard = Date.now()
      const event = JSON.parse(String(data)) as ServerEvent
      if (event.t === "ready") {
        this.#attempt = 0
        clearInterval(this.#heartbeat)
        this.#heartbeat = setInterval(() => {
          if (Date.now() - lastHeard > event.heartbeatMs * 2.5) socket.close()
          else this.send({ t: "ping" })
        }, event.heartbeatMs)
        this.#handlers.onState("online")
      }
      if (event.t !== "pong") this.#handlers.onEvent(event)
    }
    socket.onclose = ({ code }) => {
      if (this.#socket !== socket) return
      this.#socket = undefined
      clearInterval(this.#heartbeat)
      if (this.#stopped) return
      this.#handlers.onState("offline")
      if (code === closeCodes.unauthorized) this.#handlers.onRejected()
      const ceiling = Math.min(MAX_DELAY, 500 * 2 ** this.#attempt++)
      this.#timer = setTimeout(() => this.#open(), ceiling / 2 + (Math.random() * ceiling) / 2)
    }
    socket.onerror = () => undefined
  }
}
