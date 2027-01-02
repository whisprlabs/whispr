/**
 * One command for development: a private Postgres, the server and Vite, with nothing to set up.
 * With --built it serves the production build on fresh data instead, which is what the browser
 * tests use.
 */
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { startPostgres } from "./postgres.ts"

const root = join(import.meta.dirname, "..")
const built = process.argv.includes("--built")
const runs = join(root, ".data", "e2e")
// A folder per test run: on Windows a killed run can leave a process behind that holds the old one.
const data = built ? join(runs, String(Date.now())) : join(root, ".data", "dev")
if (built && existsSync(runs)) {
  for (const old of readdirSync(runs)) {
    try {
      rmSync(join(runs, old), { recursive: true, force: true })
    } catch {
      // Still held. The next run tries again.
    }
  }
}
mkdirSync(data, { recursive: true })

const postgres = await startPostgres(join(data, "postgres"), true)
await postgres.createDatabase("whispr").catch((error: Error) => {
  if (!error.message.includes("already exists")) throw error
})

const env = {
  DATABASE_URL: postgres.url("whispr"),
  ORIGIN: built ? "http://localhost:4610" : "http://localhost:4601",
  MAIL_ORIGIN: built ? "http://mail.localhost:4610" : "http://mail.localhost:4601",
  PORT: built ? "4610" : "4600",
  ...(built && { WEB_DIR: join(root, "apps/web/dist"), RATE_LIMIT_SCALE: "100" }),
  BLOB_DIR: join(data, "blobs"),
  LOG_LEVEL: "warn",
  MAIL_DOMAIN: "mail.localhost",
  MAIL_SECRET: "only-for-trying-whispr-on-this-computer",
  // Nothing listens there unless you, or a browser test, start something that does.
  RECOVERY_KEY: "only-for-trying-whispr-on-this-computer",
  MAIL_SEND_URL: "http://127.0.0.1:4611",
  // Nothing answers, so made-up addresses work. Nothing really goes out.
  MAIL_DNS: "127.0.0.1:4612",
  ...process.env,
}
// The browser tests promote an administrator, which only the command line can do.
if (built) writeFileSync(join(runs, "database-url"), env.DATABASE_URL)
const node = (args: string[], cwd: string) =>
  spawn(process.execPath, args, { cwd, stdio: "inherit", env })
const watch = built ? [] : ["--watch-path=src", "--watch-preserve-output"]
const children = [node([...watch, "src/main.ts"], join(root, "apps/server"))]
if (!built) children.push(node(["node_modules/vite/bin/vite.js"], join(root, "apps/web")))
console.log(
  `\n  Whispr      ${env.ORIGIN}\n  Mail        ${env.MAIL_ORIGIN}\n  Database    ${env.DATABASE_URL}\n`,
)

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
