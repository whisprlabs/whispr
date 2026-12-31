import { schema } from "@whispr/database"
import { and, eq, lt, sql } from "drizzle-orm"
import type { Context } from "./context.ts"
import { memberIds } from "./roster.ts"

const { conversationDevices, conversations, members } = schema

/** Records how far a device has got. Shared by the socket and the REST cursor. */
export async function acknowledge(
  { db, state }: Context,
  auth: { userId: string; deviceId: string },
  conversationId: string,
  seq: number,
): Promise<void> {
  const [updated] = await db
    .update(conversationDevices)
    .set({
      deliveredSeq: sql`least(${seq}, (select ${conversations.lastSeq} from ${conversations} where ${conversations.id} = ${conversationId}))`,
    })
    .where(
      and(
        eq(conversationDevices.conversationId, conversationId),
        eq(conversationDevices.deviceId, auth.deviceId),
        lt(conversationDevices.deliveredSeq, seq),
      ),
    )
    .returning()
  if (!updated) return
  const [member] = await db
    .select({ state: members.state })
    .from(members)
    .where(and(eq(members.conversationId, conversationId), eq(members.userId, auth.userId)))
  if (member?.state !== "active") return
  state.publish(await memberIds(db, conversationId), {
    t: "receipt",
    conversationId,
    userId: auth.userId,
    deliveredSeq: updated.deliveredSeq,
  })
}
