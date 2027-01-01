import { z } from "zod"
import { uuid } from "./common.ts"
import type { WireMessage } from "./rest.ts"

/**
 * The socket only pushes hints and new ciphertext. Postgres is the source of truth, so a client
 * that misses an event recovers by comparing sequence numbers after it reconnects.
 */
export const clientEvent = z.discriminatedUnion("t", [
  z.object({ t: z.literal("hello"), v: z.int() }),
  z.object({ t: z.literal("ping") }),
  z.object({ t: z.literal("typing"), conversationId: uuid }),
  z.object({ t: z.literal("ack"), conversationId: uuid, seq: z.int().min(0) }),
])
export type ClientEvent = z.infer<typeof clientEvent>

export type ServerEvent =
  | { t: "ready"; v: number; heartbeatMs: number }
  | { t: "pong" }
  | { t: "message"; conversationId: string; message: WireMessage }
  | { t: "conversation"; conversationId: string }
  | { t: "welcome"; conversationId: string }
  | {
      t: "receipt"
      conversationId: string
      userId: string
      deliveredSeq?: number
      readSeq?: number
    }
  | { t: "typing"; conversationId: string; userId: string }
  | { t: "presence"; userId: string; online: boolean }
  | { t: "account" }
  | { t: "contacts" }
  | { t: "official" }
  | { t: "mail" }

export const closeCodes = {
  unauthorized: 4401,
  unsupportedVersion: 4406,
  tooSlow: 4408,
  rateLimited: 4429,
  restarting: 1012,
} as const
