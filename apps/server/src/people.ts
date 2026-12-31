import { schema, type Database } from "@whispr/database"
import type { Audience, PrivacySettings, PublicUser } from "@whispr/protocol"
import { and, eq, inArray, or } from "drizzle-orm"

const { blocks, contacts, members } = schema
export type UserRow = typeof schema.users.$inferSelect

export const privacyOf = (user: Pick<UserRow, "privacy">) => user.privacy as PrivacySettings

/** `isContact` means the profile's owner has the viewer as a contact, not the reverse. */
export function publicUser(user: UserRow, isContact: boolean): PublicUser {
  const visible = isContact || privacyOf(user).profile === "everyone"
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    bio: visible ? user.bio : "",
    pronouns: visible ? user.pronouns : "",
    statusText: visible ? user.statusText : "",
    avatarId: visible ? user.avatarId : null,
  }
}

export const allows = (audience: Audience, isContact: boolean) =>
  audience === "everyone" || (audience === "contacts" && isContact)

/** Which of `ownerIds` have `viewerId` in their contacts. */
export async function contactOf(db: Database, viewerId: string, ownerIds: string[]) {
  if (ownerIds.length === 0) return new Set<string>()
  const rows = await db
    .select({ id: contacts.userId })
    .from(contacts)
    .where(and(eq(contacts.contactId, viewerId), inArray(contacts.userId, ownerIds)))
  return new Set([viewerId, ...rows.map((row) => row.id)])
}

export async function blockedEitherWay(db: Database, userId: string, others: string[]) {
  if (others.length === 0) return false
  const [row] = await db
    .select({ id: blocks.userId })
    .from(blocks)
    .where(
      or(
        and(eq(blocks.userId, userId), inArray(blocks.blockedId, others)),
        and(eq(blocks.blockedId, userId), inArray(blocks.userId, others)),
      ),
    )
    .limit(1)
  return row !== undefined
}

/** Tells everyone in the user's conversations that the set of devices or people changed. */
export async function conversationAudience(db: Database, userId: string) {
  const mine = db
    .select({ id: members.conversationId })
    .from(members)
    .where(eq(members.userId, userId))
  const rows = await db
    .select({ conversationId: members.conversationId, userId: members.userId })
    .from(members)
    .where(inArray(members.conversationId, mine))
  const audience = new Map<string, string[]>()
  for (const row of rows) {
    audience.set(row.conversationId, [...(audience.get(row.conversationId) ?? []), row.userId])
  }
  return audience
}
