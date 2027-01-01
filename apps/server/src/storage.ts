import { randomUUID } from "node:crypto"
import type { Readable } from "node:stream"
import { schema, type Transaction } from "@whispr/database"
import { limits } from "@whispr/protocol"
import { eq, sql, sum } from "drizzle-orm"
import type { Context } from "./context.ts"
import { HttpError } from "./errors.ts"

const { blobs } = schema
// Files still arriving, which the database doesn't know about yet.
// shortcut: counted per process. Move it to the database before running several api processes.
let arriving = 0

/** Writes a file and its row, or neither. `also` runs in the same transaction. */
export async function storeBlob(
  ctx: Context,
  body: Readable,
  about: Pick<typeof blobs.$inferInsert, "ownerId" | "conversationId" | "avatar">,
  size: { allowed: number; expected: number },
  also?: (tx: Transaction, id: string) => Promise<unknown>,
): Promise<string> {
  const { db } = ctx
  const { ownerId } = about
  await ctx.blobs.requireSpace()
  const expected = Math.min(size.expected, size.allowed)
  arriving += expected
  try {
    const [used] = await db
      .select({
        everyone: sum(blobs.size).mapWith(Number),
        mine: ownerId
          ? sql`sum(${blobs.size}) filter (where ${eq(blobs.ownerId, ownerId)})`.mapWith(Number)
          : sql`0`.mapWith(Number),
      })
      .from(blobs)
    const remaining = limits.storageQuotaBytes - (used?.mine ?? 0)
    if (remaining <= 0) {
      throw new HttpError(413, "quota_exceeded", "You've used all of your upload space for now")
    }
    if ((used?.everyone ?? 0) + arriving > ctx.config.UPLOAD_LIMIT_MB * 1024 ** 2) {
      throw new HttpError(413, "storage_full", "This server has no room for more files right now")
    }
    const id = randomUUID()
    const written = await ctx.blobs.write(id, body, Math.min(size.allowed, remaining))
    try {
      await db.transaction(async (tx) => {
        await tx.insert(blobs).values({ ...about, id, size: written })
        await also?.(tx, id)
      })
    } catch (error) {
      await ctx.blobs.remove(id)
      throw error
    }
    return id
  } finally {
    arriving -= expected
  }
}
