import { schema } from "@whispr/database"
import { limits } from "@whispr/protocol"
import { and, eq, inArray, isNotNull, isNull, lt, notExists, or, sql } from "drizzle-orm"
import type { Context } from "./context.ts"

const {
  auditLog,
  blobs,
  conversationDevices,
  conversations,
  devices,
  mail,
  mailDeliveries,
  members,
  messages,
  officialMessages,
  emailCodes,
  passkeyChallenges,
  reports,
  sessions,
  users,
  welcomes,
} = schema
const HOUR = 3_600_000
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * HOUR)
const dayString = (days: number) => daysAgo(days).toISOString().slice(0, 10)

/** Everything the privacy policy says is deleted is deleted here. */
export async function cleanUp({ db, blobs: files }: Context): Promise<void> {
  // Only the prefix every live device has received goes, so the log never gets a hole.
  await db.execute(sql`
    delete from ${messages} m using (
      select ${conversationDevices.conversationId} as id, min(${conversationDevices.deliveredSeq}) as seq
      from ${conversationDevices}
      join ${devices} on ${devices.id} = ${conversationDevices.deviceId}
      where not ${conversationDevices.stale} and ${devices.revokedAt} is null
      group by 1
    ) done
    where m.conversation_id = done.id and m.seq <= done.seq and m.at < now() - interval '1 hour'
  `)
  const expired = daysAgo(limits.retentionDays)
  await db.delete(messages).where(lt(messages.at, expired))
  await db.delete(welcomes).where(lt(welcomes.at, expired))
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()))
  await db.delete(emailCodes).where(lt(emailCodes.expiresAt, new Date()))
  await db.delete(passkeyChallenges).where(lt(passkeyChallenges.expiresAt, new Date()))
  await db.delete(reports).where(lt(reports.resolvedAt, daysAgo(90)))
  await db.delete(officialMessages).where(lt(officialMessages.at, daysAgo(90)))
  await db.delete(auditLog).where(lt(auditLog.at, daysAgo(365)))

  await db
    .delete(conversations)
    .where(notExists(db.select().from(members).where(eq(members.conversationId, conversations.id))))

  // Silent devices would otherwise keep receiving keys forever.
  await db
    .update(devices)
    .set({ revokedAt: new Date() })
    .where(and(isNull(devices.revokedAt), lt(devices.lastSeenDay, dayString(120))))
  await db
    .delete(devices)
    .where(
      or(
        and(isNull(devices.approvedAt), lt(devices.createdAt, daysAgo(7))),
        and(
          isNotNull(devices.revokedAt),
          lt(devices.revokedAt, daysAgo(1)),
          notExists(
            db
              .select()
              .from(conversationDevices)
              .where(eq(conversationDevices.deviceId, devices.id)),
          ),
        ),
      ),
    )

  // Removed devices never come for their mail. Once nobody else will either, it goes.
  await db
    .delete(mailDeliveries)
    .where(
      inArray(
        mailDeliveries.deviceId,
        db.select({ id: devices.id }).from(devices).where(isNotNull(devices.revokedAt)),
      ),
    )
  await db
    .delete(mail)
    .where(notExists(db.select().from(mailDeliveries).where(eq(mailDeliveries.mailId, mail.id))))

  const unused = await db
    .select({ id: blobs.id })
    .from(blobs)
    .where(
      or(
        and(isNotNull(blobs.conversationId), lt(blobs.at, expired)),
        and(
          eq(blobs.avatar, false),
          isNull(blobs.conversationId),
          notExists(db.select().from(mail).where(eq(mail.blobId, blobs.id))),
        ),
        and(
          eq(blobs.avatar, true),
          lt(blobs.at, daysAgo(1)),
          notExists(db.select().from(users).where(eq(users.avatarId, blobs.id))),
        ),
      ),
    )
    .limit(5000)
  await Promise.all(unused.map(({ id }) => files.remove(id)))
  if (unused.length > 0) {
    await db.delete(blobs).where(
      inArray(
        blobs.id,
        unused.map((row) => row.id),
      ),
    )
  }
}

export function startWorker(ctx: Context): () => Promise<void> {
  let running = Promise.resolve()
  const tick = () => {
    // Every step is idempotent, so two workers overlapping is wasteful but harmless.
    running = cleanUp(ctx).catch((error: Error) => console.error("cleanup:", error.message))
  }
  const first = setTimeout(tick, 10_000)
  const timer = setInterval(tick, HOUR)
  return () => {
    clearTimeout(first)
    clearInterval(timer)
    return running
  }
}
