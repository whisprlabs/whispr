import { createHmac, randomBytes } from "node:crypto"
import { EventEmitter } from "node:events"
import type { ServerEvent } from "@whispr/protocol"
import { Redis } from "ioredis"
import { HttpError } from "./errors.ts"

export type BusEvent = ServerEvent | { t: "revoked"; deviceId: string }
const ONLINE_SECONDS = 75

/** What several processes must agree on: event fan-out, presence and rate-limit counters. */
export interface SharedState {
  publish(userIds: Iterable<string>, event: BusEvent): void
  subscribe(userId: string, listener: (event: BusEvent) => void): Promise<() => void>
  setOnline(userId: string, online: boolean): Promise<void>
  online(userIds: string[]): Promise<Set<string>>
  increment(key: string, seconds: number): Promise<number>
  ping(): Promise<void>
  close(): Promise<void>
}

export function memoryState(): SharedState {
  const bus = new EventEmitter().setMaxListeners(0)
  const online = new Set<string>()
  const counters = new Map<string, { count: number; until: number }>()
  const sweep = setInterval(() => {
    for (const [key, { until }] of counters) if (until < Date.now()) counters.delete(key)
  }, 60_000).unref()
  return {
    publish: (userIds, event) => {
      for (const id of new Set(userIds)) bus.emit(id, event)
    },
    subscribe: (userId, listener) => {
      bus.on(userId, listener)
      return Promise.resolve(() => void bus.off(userId, listener))
    },
    setOnline: (userId, value) => {
      if (value) online.add(userId)
      else online.delete(userId)
      return Promise.resolve()
    },
    online: (ids) => Promise.resolve(new Set(ids.filter((id) => online.has(id)))),
    increment: (key, seconds) => {
      const current = counters.get(key)
      const entry =
        current && current.until > Date.now()
          ? current
          : { count: 0, until: Date.now() + seconds * 1000 }
      entry.count++
      counters.set(key, entry)
      return Promise.resolve(entry.count)
    },
    ping: () => Promise.resolve(),
    close: () => {
      clearInterval(sweep)
      return Promise.resolve()
    },
  }
}

export function redisState(url: string): SharedState {
  const redis = new Redis(url)
  const subscriber = new Redis(url)
  for (const client of [redis, subscriber]) {
    client.on("error", (error: Error) => console.error("redis:", error.message))
  }
  const local = new EventEmitter().setMaxListeners(0)
  subscriber.on("message", (channel: string, data: string) => {
    local.emit(channel, JSON.parse(data) as BusEvent)
  })
  const channel = (userId: string) => `whispr:user:${userId}`
  const onlineKey = (userId: string) => `whispr:online:${userId}`
  return {
    publish: (userIds, event) => {
      const data = JSON.stringify(event)
      const pipeline = redis.pipeline()
      for (const id of new Set(userIds)) pipeline.publish(channel(id), data)
      // A lost push is recovered by the client's next sync, so this never fails the request.
      pipeline.exec().catch((error: Error) => console.error("publish failed:", error.message))
    },
    subscribe: async (userId, listener) => {
      const name = channel(userId)
      local.on(name, listener)
      if (local.listenerCount(name) === 1) await subscriber.subscribe(name)
      return () => {
        local.off(name, listener)
        if (local.listenerCount(name) === 0) void subscriber.unsubscribe(name)
      }
    },
    // shortcut: someone online on two nodes blinks offline until the other node's next heartbeat.
    setOnline: async (userId, value) => {
      if (value) await redis.set(onlineKey(userId), "1", "EX", ONLINE_SECONDS)
      else await redis.del(onlineKey(userId))
    },
    online: async (ids) => {
      if (ids.length === 0) return new Set()
      const values = await redis.mget(ids.map(onlineKey))
      return new Set(ids.filter((_, index) => values[index] !== null))
    },
    increment: async (key, seconds) => {
      const name = `whispr:limit:${key}`
      const results = await redis.multi().incr(name).expire(name, seconds, "NX").exec()
      return Number(results?.[0]?.[1] ?? 0)
    },
    ping: async () => void (await redis.ping()),
    close: async () => {
      await Promise.all([redis.quit(), subscriber.quit()])
    },
  }
}

export class RateLimiter {
  readonly #state: SharedState
  readonly #scale: number
  // Random per process and never stored, so counters cannot be traced back to an address.
  readonly #salt = randomBytes(32)

  constructor(state: SharedState, scale: number) {
    this.#state = state
    this.#scale = scale
  }

  async hit(bucket: string, subject: string, max: number, seconds: number): Promise<void> {
    const digest = createHmac("sha256", this.#salt).update(subject).digest("base64url")
    const count = await this.#state.increment(`${bucket}:${digest}`, seconds)
    if (count > max * this.#scale) {
      throw new HttpError(429, "rate_limited", "Too many attempts. Wait a little and try again.")
    }
  }
}
