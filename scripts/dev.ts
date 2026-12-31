/**
 * One command for development: a private Postgres, the server and Vite, with nothing to set up.
 * With --built it serves the production build on fresh data instead, which is what the browser
 * tests use.
 */
import { spawn } from "node:child_process"
import { mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { startPostgres } from "./postgres.ts"

const root = join(import.meta.dirname, "..")
const built = process.argv.includes("--built")
const data = join(root, ".data", built ? "e2e" : "dev")
if (built) rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })

const postgres = await startPostgres(join(data, "postgres"), true)
await postgres.createDatabase("whispr").catch((error: Error) => {
  if (!error.message.includes("already exists")) throw error
})

const env = {
  DATABASE_URL: postgres.url("whispr"),
  ORIGIN: built ? "http://localhost:4610" : "http://localhost:4601",
  PORT: built ? "4610" : "4600",
  ...(built && { WEB_DIR: join(root, "apps/web/dist"), RATE_LIMIT_SCALE: "100" }),
  BLOB_DIR: join(data, "blobs"),
  LOG_LEVEL: "warn",
  ...process.env,
}
const node = (args: string[], cwd: string) =>
  spawn(process.execPath, args, { cwd, stdio: "inherit", env })
const watch = built ? [] : ["--watch-path=src", "--watch-preserve-output"]
const children = [node([...watch, "src/main.ts"], join(root, "apps/server"))]
if (!built) children.push(node(["node_modules/vite/bin/vite.js"], join(root, "apps/web")))
console.log(`\n  Whispr      ${env.ORIGIN}\n  Database    ${env.DATABASE_URL}\n`)

let stopping = false
async function stop(code: number) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill()
  await postgres.stop()
  process.exit(code)
}
for (const child of children) child.once("exit", (code) => void stop(code ?? 0))
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void stop(0))
