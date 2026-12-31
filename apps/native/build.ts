/**
 * Builds the installers for one server: WHISPR_SERVER=https://chat.example.org pnpm app
 * Add "android" for the Android app, which needs a signing key: WHISPR_SIGNING, see the README.
 * "android --debug" makes a copy for the tests instead. The results and the list the website reads land in out/.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const here = import.meta.dirname
const web = join(here, "../web")
const android = process.argv.includes("android")
const debug = process.argv.includes("--debug")
const { version } = JSON.parse(readFileSync(join(web, "package.json"), "utf8")) as {
  version: string
}
if (!process.env.WHISPR_SERVER) {
  console.error("Set WHISPR_SERVER to the address of your server, like https://chat.example.org")
  process.exit(1)
}
if (android && !debug && !process.env.WHISPR_SIGNING) {
  console.error("Set WHISPR_SIGNING to your signing file. Phones refuse apps without a signature.")
  process.exit(1)
}
const server = new URL(process.env.WHISPR_SERVER).origin
const target = process.env.CARGO_TARGET_DIR ?? join(here, "target")

function run(cwd: string, script: string, args: string[]) {
  const env = { ...process.env, VITE_SERVER: server }
  const { status } = spawnSync(process.execPath, [script, ...args], { cwd, stdio: "inherit", env })
  if (status !== 0) process.exit(status ?? 1)
}

run(web, "node_modules/vite/bin/vite.js", ["build", "--mode", "app"])
const config = {
  version,
  // A second identifier installs next to the real app, with its own data.
  ...(process.env.WHISPR_APP_ID && { identifier: process.env.WHISPR_APP_ID }),
  app: {
    security: {
      csp: [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        `connect-src 'self' ipc: http://ipc.localhost blob: ${server} ${server.replace(/^http/, "ws")}`,
        "img-src 'self' blob: data:",
        "media-src blob:",
        "font-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; "),
    },
  },
}
// Phones are aarch64 or armv7. Emulators on a PC are x86_64.
const chips = debug ? ["x86_64"] : ["aarch64", "armv7", "x86_64"]
const command = android
  ? ["android", "build", "--apk", ...(debug ? ["--debug"] : []), "--target", ...chips]
  : ["build"]
run(here, "node_modules/@tauri-apps/cli/tauri.js", [...command, "--config", JSON.stringify(config)])

const folder = android
  ? join(here, "gen/android/app/build/outputs/apk/universal", debug ? "debug" : "release")
  : join(target, "release/bundle/nsis")
const built = readdirSync(folder).find((name) =>
  android
    ? name.endsWith(debug ? "-debug.apk" : "-release.apk")
    : name.includes(`_${version}_`) && name.endsWith(".exe"),
)
if (!built) throw new Error(`No installer in ${folder}`)
if (debug) {
  console.log(`\n  ${join(folder, built)}\n`)
  process.exit()
}
const data = readFileSync(join(folder, built))
const file = `whispr-${version}.${android ? "apk" : "exe"}`

const out = join(here, "out")
mkdirSync(out, { recursive: true })
writeFileSync(join(out, file), data)
const list = join(out, "apps.json")
const before = existsSync(list)
  ? (JSON.parse(readFileSync(list, "utf8")) as { version: string })
  : undefined
const entry = { file, size: data.length, sha256: createHash("sha256").update(data).digest("hex") }
writeFileSync(
  list,
  JSON.stringify(
    {
      // A list only ever names installers of one version.
      ...(before?.version === version && before),
      version,
      [android ? "android" : "windows"]: entry,
    },
    null,
    2,
  ),
)
console.log(`\n  ${join(out, file)}\n  ${(data.length / 1e6).toFixed(1)} MB for ${server}\n`)
