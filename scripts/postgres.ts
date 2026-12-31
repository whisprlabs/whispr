import { existsSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import EmbeddedPostgres from "embedded-postgres"

export const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })

/** A real Postgres for development and tests, with nothing to install or configure. */
export async function startPostgres(dir: string, persistent: boolean) {
  const port = await freePort()
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    user: "whispr",
    password: "local-only",
    port,
    persistent,
    // Windows would otherwise pick a legacy code page.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    postgresFlags: ["-c", "listen_addresses=127.0.0.1"],
    onLog: () => undefined,
    onError: (error) => {
      if (error) console.error(String(error))
    },
  })
  if (!existsSync(join(dir, "PG_VERSION"))) await server.initialise()
  await server.start()
  return {
    url: (database: string) => `postgres://whispr:local-only@127.0.0.1:${port}/${database}`,
    createDatabase: (name: string) => server.createDatabase(name),
    stop: () => server.stop(),
  }
}
