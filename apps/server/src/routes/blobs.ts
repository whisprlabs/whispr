import { randomUUID } from "node:crypto"
import type { Readable } from "node:stream"
import { schema } from "@whispr/database"
import { blobQuery, idParams, limits } from "@whispr/protocol"
import { and, eq, sum } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { approved } from "../auth.ts"
import type { Context } from "../context.ts"
import { HttpError, notFound } from "../errors.ts"

const { blobs, members } = schema
// AES-GCM adds a 16 byte tag.
const SEALED_LIMIT = limits.attachmentBytes + 16

export function blobRoutes(app: FastifyInstance, ctx: Context) {
  const { db, limiter } = ctx

  app.addContentTypeParser("application/octet-stream", (_request, payload, done) => {
    done(null, payload)
  })

  async function requireMember(conversationId: string, userId: string) {
    const [row] = await db
      .select()
      .from(members)
      .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId)))
    if (!row) throw notFound("Conversation not found")
  }

  app.post("/blobs", { bodyLimit: SEALED_LIMIT }, async (request) => {
    const { userId } = approved(request)
    await limiter.hit("upload", userId, 120, 3600)
    const { conversationId } = blobQuery.parse(request.query)
    if (conversationId) await requireMember(conversationId, userId)
    if (!request.body) throw new HttpError(400, "bad_request", "The file is empty")
    const [used] = await db
      .select({ bytes: sum(blobs.size).mapWith(Number) })
      .from(blobs)
      .where(eq(blobs.ownerId, userId))
    const remaining = limits.storageQuotaBytes - (used?.bytes ?? 0)
    if (remaining <= 0) {
      throw new HttpError(413, "quota_exceeded", "You've used all of your upload space for now")
    }
    const id = randomUUID()
    const max = Math.min(conversationId ? SEALED_LIMIT : limits.avatarBytes, remaining)
    const size = await ctx.blobs.write(id, request.body as Readable, max)
    try {
      await db.insert(blobs).values({
        id,
        ownerId: userId,
        conversationId: conversationId ?? null,
        avatar: conversationId === undefined,
        size,
      })
    } catch (error) {
      await ctx.blobs.remove(id)
      throw error
    }
    return { id }
  })

  app.get("/blobs/:id", async (request, reply) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    const [blob] = await db.select().from(blobs).where(eq(blobs.id, id))
    if (!blob) throw notFound("That file is no longer available")
    if (!blob.avatar) {
      if (!blob.conversationId) throw notFound("That file is no longer available")
      await requireMember(blob.conversationId, userId)
    }
    // Always opaque bytes: the client decides what is safe to draw, the browser never sniffs.
    return reply
      .header("content-type", "application/octet-stream")
      .header("content-disposition", "attachment")
      .header("content-length", blob.size)
      .header("cache-control", "private, max-age=31536000, immutable")
      .send(ctx.blobs.read(id))
  })
}
