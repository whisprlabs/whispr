import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { TestProject } from "vitest/node"
import { startPostgres } from "../../../scripts/postgres.ts"

declare module "vitest" {
  interface ProvidedContext {
    adminUrl: string
  }
}

/** Uses TEST_DATABASE_URL when CI provides a server, otherwise starts a private one. */
export default async function setup(project: TestProject) {
  if (process.env.TEST_DATABASE_URL) {
    project.provide("adminUrl", process.env.TEST_DATABASE_URL)
    return
  }
  const dir = await mkdtemp(join(tmpdir(), "whispr-pg-"))
  const postgres = await startPostgres(dir, false)
  project.provide("adminUrl", postgres.url("postgres"))
  return async () => {
    await postgres.stop()
    // Windows releases the files a moment after Postgres exits.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}
