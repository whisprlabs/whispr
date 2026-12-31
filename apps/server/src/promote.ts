/** Makes an existing account an administrator, with both badges: node apps/server/src/promote.ts <username> */
import { connect, schema } from "@whispr/database"
import { eq } from "drizzle-orm"

const [username] = process.argv.slice(2)
if (!username || !process.env.DATABASE_URL) {
  console.error("Usage: DATABASE_URL=... node apps/server/src/promote.ts <username>")
  process.exit(1)
}
const { db, pool } = connect(process.env.DATABASE_URL)
const updated = await db
  .update(schema.users)
  .set({ role: "admin", verified: true, staff: true })
  .where(eq(schema.users.username, username.toLowerCase()))
  .returning()
await pool.end()
console.log(updated.length ? `${username} is now an administrator` : `No account named ${username}`)
process.exit(updated.length ? 0 : 1)
