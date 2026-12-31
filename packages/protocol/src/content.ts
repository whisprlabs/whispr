import { z } from "zod"
import { limits, uuid } from "./common.ts"

/** What travels inside the MLS ciphertext. The server never sees any of this. */
const body = z.string().max(limits.bodyChars)
const expiresIn = z.int().min(5).max(31_536_000).nullable()

export const attachment = z.object({
  blobId: uuid,
  key: z.base64().length(44),
  iv: z.base64().length(16),
  name: z.string().min(1).max(200),
  mime: z.string().max(120),
  size: z.int().min(0).max(limits.attachmentBytes),
  width: z.int().positive().max(20_000).optional(),
  height: z.int().positive().max(20_000).optional(),
  duration: z.number().min(0).max(86_400).optional(),
  voice: z.boolean().optional(),
})
export type Attachment = z.infer<typeof attachment>

const base = { id: uuid, replyTo: uuid.optional(), forwarded: z.boolean().optional(), expiresIn }

export const content = z.discriminatedUnion("t", [
  z.object({ t: z.literal("text"), ...base, body: body.min(1) }),
  z.object({ t: z.literal("file"), ...base, body, file: attachment }),
  z.object({ t: z.literal("edit"), target: uuid, body: body.min(1) }),
  z.object({ t: z.literal("delete"), target: uuid }),
  z.object({
    t: z.literal("react"),
    target: uuid,
    emoji: z.string().min(1).max(16),
    on: z.boolean(),
  }),
  z.object({ t: z.literal("pin"), target: uuid, on: z.boolean() }),
  z.object({
    t: z.literal("meta"),
    name: z.string().trim().max(80),
    description: z.string().trim().max(500),
    expiresIn,
  }),
])
export type Content = z.infer<typeof content>
