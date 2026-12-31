import { schema, type Database, type Transaction } from "@whispr/database"
import type { ConversationDetail, RosterDevice } from "@whispr/protocol"
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { contactOf, privacyOf, publicUser } from "./people.ts"

const { conversationDevices, conversations, devices, members, users } = schema

/** Devices that should hold keys: approved, not revoked, and owned by a current member. */
export async function expectedDevices(
  db: Database | Transaction,
  conversationIds: string[],
): Promise<Map<string, RosterDevice[]>> {
  const roster = new Map<string, RosterDevice[]>(conversationIds.map((id) => [id, []]))
  if (conversationIds.length === 0) return roster
  const rows = await db
    .select({
      conversationId: members.conversationId,
      id: devices.id,
      userId: devices.userId,
      signatureKey: devices.signatureKey,
      stale: conversationDevices.stale,
    })
    .from(members)
    .innerJoin(devices, eq(devices.userId, members.userId))
    .leftJoin(
      conversationDevices,
      and(
        eq(conversationDevices.conversationId, members.conversationId),
        eq(conversationDevices.deviceId, devices.id),
      ),
    )
    .where(
      and(
        inArray(members.conversationId, conversationIds),
        isNotNull(devices.approvedAt),
        isNull(devices.revokedAt),
      ),
    )
  for (const { conversationId, stale, ...device } of rows) {
    roster.get(conversationId)!.push({ ...device, live: stale === false })
  }
  return roster
}

/** True while a device that should be gone still holds the current group keys. */
export async function hasOutsiders(db: Database | Transaction, conversationId: string) {
  const [row] = await db
    .select({ id: conversationDevices.deviceId })
    .from(conversationDevices)
    .innerJoin(devices, eq(devices.id, conversationDevices.deviceId))
    .leftJoin(
      members,
      and(
        eq(members.conversationId, conversationDevices.conversationId),
        eq(members.userId, devices.userId),
      ),
    )
    .where(
      and(
        eq(conversationDevices.conversationId, conversationId),
        or(isNotNull(devices.revokedAt), isNull(members.userId)),
      ),
    )
    .limit(1)
  return row !== undefined
}

export async function memberIds(db: Database | Transaction, conversationId: string) {
  const rows = await db
    .select({ id: members.userId })
    .from(members)
    .where(eq(members.conversationId, conversationId))
  return rows.map((row) => row.id)
}

export async function loadDetails(
  db: Database,
  viewerId: string,
  only?: string,
): Promise<ConversationDetail[]> {
  const mine = await db
    .select({ conversation: conversations })
    .from(members)
    .innerJoin(conversations, eq(conversations.id, members.conversationId))
    .where(and(eq(members.userId, viewerId), only ? eq(conversations.id, only) : undefined))
  const ids = mine.map((row) => row.conversation.id)
  if (ids.length === 0) return []

  const [people, roster, delivered] = await Promise.all([
    db
      .select({ member: members, user: users })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(inArray(members.conversationId, ids)),
    expectedDevices(db, ids),
    db
      .select({
        conversationId: conversationDevices.conversationId,
        userId: devices.userId,
        seq: sql<number>`max(${conversationDevices.deliveredSeq})`.mapWith(Number),
      })
      .from(conversationDevices)
      .innerJoin(devices, eq(devices.id, conversationDevices.deviceId))
      .where(inArray(conversationDevices.conversationId, ids))
      .groupBy(conversationDevices.conversationId, devices.userId),
  ])
  const contacts = await contactOf(db, viewerId, [...new Set(people.map((p) => p.user.id))])
  const deliveredTo = new Map(delivered.map((d) => [`${d.conversationId}:${d.userId}`, d.seq]))
  const viewer = people.find((p) => p.user.id === viewerId)
  const viewerShares = viewer ? privacyOf(viewer.user).readReceipts : false

  return mine.map(({ conversation: c }) => ({
    id: c.id,
    kind: c.kind,
    generation: c.generation,
    epoch: c.epoch,
    lastSeq: c.lastSeq,
    announceOnly: c.announceOnly,
    createdAt: c.createdAt.toISOString(),
    devices: roster.get(c.id)!,
    members: people
      .filter(({ member }) => member.conversationId === c.id)
      .map(({ member, user }) => {
        const self = user.id === viewerId
        const accepted = member.state === "active"
        // Read receipts are reciprocal, and nothing leaks before a request is accepted.
        const readVisible =
          self || (accepted && viewerShares && privacyOf(user).readReceipts)
        return {
          user: publicUser(user, contacts.has(user.id)),
          role: member.role,
          state: member.state,
          readSeq: readVisible ? member.readSeq : 0,
          deliveredSeq: self || accepted ? (deliveredTo.get(`${c.id}:${user.id}`) ?? 0) : 0,
        }
      }),
  }))
}
