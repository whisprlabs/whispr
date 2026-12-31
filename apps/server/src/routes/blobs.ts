import { randomUUID } from "node:crypto"
import type { Readable } from "node:stream"
import { schema } from "@whispr/database"
import { blobQuery, idParams, limits } from "@whispr/protocol"
import { and, eq, sql, sum } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { approved } from "../auth.ts"
import type { Context } from "../context.ts"
import { HttpError, notFound } from "../errors.ts"

const { blobs, members } = schema
// AES-GCM adds a 16 byte tag.
const SEALED_LIMIT = limits.attachmentBytes + 16

export function blobRoutes(app: FastifyInstance, ctx: Context) {
  const { db, limiter } = ctx
  const serverLimit = ctx.config.UPLOAD_LIMIT_MB * 1024 ** 2
  // Files still arriving, which the database doesn't know about yet.
  // shortcut: counted per process. Move it to the database before running several api processes.
  let arriving = 0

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
    limiter.hit("upload", userId, 120, 3600)
    const { conversationId } = blobQuery.parse(request.query)
    if (conversationId) await requireMember(conversationId, userId)
    if (!request.body) throw new HttpError(400, "bad_request", "The file is empty")
    await ctx.blobs.requireSpace()
    const allowed = conversationId ? SEALED_LIMIT : limits.avatarBytes
    const expected = Math.min(Number(request.headers["content-length"] ?? allowed), allowed)
    arriving += expected
    try {
      const [used] = await db
        .select({
          everyone: sum(blobs.size).mapWith(Number),
          mine: sql`sum(${blobs.size}) filter (where ${eq(blobs.ownerId, userId)})`.mapWith(Number),
        })
        .from(blobs)
      const remaining = limits.storageQuotaBytes - (used?.mine ?? 0)
      if (remaining <= 0) {
        throw new HttpError(413, "quota_exceeded", "You've used all of your upload space for now")
      }
      if ((used?.everyone ?? 0) + arriving > serverLimit) {
        throw new HttpError(413, "storage_full", "This server has no room for more files right now")
      }
      const id = randomUUID()
      const size = await ctx.blobs.write(id, request.body as Readable, Math.min(allowed, remaining))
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
    } finally {
      arriving -= expected
    }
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

  app.delete("/blobs/:id", async (request) => {
    const { userId } = approved(request)
    const { id } = idParams.parse(request.params)
    const [gone] = await db
      .delete(blobs)
      .where(and(eq(blobs.id, id), eq(blobs.ownerId, userId), eq(blobs.avatar, false)))
      .returning()
    if (!gone) throw notFound("That file is no longer available")
    await ctx.blobs.remove(id)
    return { ok: true }
  })
}
