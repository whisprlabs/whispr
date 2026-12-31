import { fileURLToPath } from "node:url"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import pg from "pg"
import * as schema from "./schema.ts"

export { schema }

export function connect(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 20 })
  // An idle client losing its connection must not take the process down.
  pool.on("error", (error) => console.error("postgres pool:", error.message))
  return { db: drizzle(pool, { schema }), pool }
}
export type Database = ReturnType<typeof connect>["db"]
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

export const migrateDatabase = (db: Database) =>
  migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) })
