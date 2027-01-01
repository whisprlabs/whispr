/**
 * Drives the real apps. Build one for the test server first, then point WHISPR_APP at it.
 * Windows: WHISPR_SERVER=http://localhost:4610 WHISPR_APP_ID=org.whisprlabs.test pnpm --filter @whispr/native app
 * Android: WHISPR_SERVER=http://localhost:4610 pnpm --filter @whispr/native app android --debug
 * The second needs a running emulator, and removes Whispr from it.
 *
 * To test updating, set WHISPR_UPDATE to a newer one, built for http://127.0.0.1:4610, another address
 * of the same server. On Windows it replaces the file WHISPR_APP points at, as the installer would.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { chromium, expect, test, type Page } from "@playwright/test"
import {
  PASSWORD,
  authenticatorCode,
  connect,
  said,
  shownCode,
  signUp,
  turnOnTwoStep,
  watch,
  write,
} from "./helpers.ts"

const file = process.env.WHISPR_APP
const update = process.env.WHISPR_UPDATE
const android = file?.endsWith(".apk") ?? false
const system = android ? "Android" : "Windows"
const PORT = 9333

interface Device {
  install: () => void
  update: (file: string) => void
  start: () => void
  /** Killed, not closed: what counts is what already reached the disk. */
  kill: () => Promise<void> | void
  database: () => Buffer
  remove: () => void
}

let running: ChildProcess | undefined
const powershell = (command: string) =>
  spawnSync("powershell", ["-NoProfile", "-Command", command]).stdout.toString().trim()

function windows(): Device {
  const folders = [process.env.APPDATA, process.env.LOCALAPPDATA].map((root) =>
    join(root ?? "", "org.whisprlabs.test"),
  )
  const forget = () => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 20 })
  }
  return {
    install: forget,
    update: (newer) => copyFileSync(newer, file!),
    start: () => {
      const WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${PORT}`
      running = spawn(file!, { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS } })
    },
    kill: async () => {
      const gone = new Promise((resolve) => running?.once("exit", resolve))
      if (running?.kill()) await gone
      running = undefined
    },
    database: () => readFileSync(join(folders[0]!, "whispr.db")),
    remove: forget,
  }
}

function phone(): Device {
  const id = "org.whisprlabs.whispr"
  const adb = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync("adb", args, { maxBuffer: 1e8 })
    if (status !== 0) throw new Error(`adb ${args.join(" ")}: ${stderr.toString()}`)
    return stdout
  }
  const remove = () => void spawnSync("adb", ["uninstall", id])
  return {
    install: () => {
      remove()
      adb("install", file!)
      // Inside the emulator, localhost is the emulator.
      adb("reverse", "tcp:4610", "tcp:4610")
    },
    update: (apk) => void adb("install", "-r", apk),
    start: () => adb("shell", "am", "start", "-W", "-n", `${id}/.MainActivity`),
    kill: () => void adb("shell", "am", "force-stop", id),
    database: () => adb("exec-out", "run-as", id, "cat", "whispr.db"),
    remove,
  }
}
const device = android ? phone() : windows()

async function launch(problems: string[]): Promise<Page> {
  device.start()
  let page: Page | undefined
  await expect(async () => {
    if (android) {
      const pid = spawnSync("adb", ["shell", "pidof", "org.whisprlabs.whispr"]).stdout
      const socket = `localabstract:webview_devtools_remote_${pid.toString().trim()}`
      spawnSync("adb", ["forward", `tcp:${PORT}`, socket])
    }
    // Phones refuse the settings Playwright normally starts with.
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, {
      noDefaults: android,
      timeout: 15_000,
    })
    page = browser
      .contexts()[0]!
      .pages()
      .find((p) => p.url().startsWith("https://tauri.localhost"))
    expect(page).toBeDefined()
  }).toPass({ timeout: 45_000 })
  watch(page!, problems)
  return page!
}

/** What the phone really shows, bars and keyboard included. */
function screen(name: string) {
  const options = { maxBuffer: 1e8 }
  mkdirSync("test-results", { recursive: true })
  const picture = spawnSync("adb", ["exec-out", "screencap", "-p"], options).stdout
  writeFileSync(`test-results/android-${name}.png`, picture)
}

// A recording can't be saved for an app that gets killed halfway.
test.use({ trace: "off" })

test.describe(`the ${system} app`, () => {
  test.skip(!file || !existsSync(file), "WHISPR_APP isn't set")
  test.beforeAll(device.install)
  test.afterAll(async () => {
    if (android) {
      screen("end")
      const log = spawnSync("adb", ["logcat", "-d", "-t", "3000"], { maxBuffer: 1e8 }).stdout
      writeFileSync("test-results/android-log.txt", log)
    }
    await device.kill()
    device.remove()
  })

  test("takes over from the browser and keeps everything after a restart", async ({ browser }) => {
    test.setTimeout(android ? 240_000 : 120_000)
    const problems: string[] = []
    const ann = await signUp(browser, "Ann")
    const ben = await signUp(browser, "Ben")
    await connect(ann, ben, "written in the browser")
    await ben.page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("a file from before"),
      })
    await ben.page.getByRole("button", { name: "Send", exact: true }).click()
    await expect(ben.page.getByRole("log").getByText("notes.txt")).toBeVisible()

    // Versions from before two-step sign-in have nowhere to enter a code.
    const secret = update ? null : await turnOnTwoStep(ben.page)

    let app = await launch(problems)
    await app.getByLabel("Username").fill(ben.username)
    await app.getByLabel("Password").fill(PASSWORD)
    await app.getByRole("button", { name: "Sign in" }).click()
    if (secret) {
      await app.getByLabel("Code from your").fill(authenticatorCode(secret, 1))
      await app.getByRole("button", { name: "Sign in" }).click()
    }
    const code = await shownCode(app)

    await ben.page.getByRole("link", { name: "Settings" }).click()
    await ben.page.getByRole("link", { name: "Data and storage" }).click()
    await ben.page.getByRole("button", { name: "Move to an app" }).click()
    const dialog = ben.page.getByRole("dialog")
    await expect(dialog.getByText(`${system} app`)).toBeVisible()
    await expect(dialog.getByText(code)).toBeVisible()
    await dialog.getByRole("button", { name: "Codes match, move" }).click()
    await expect(
      dialog.getByText(new RegExp(`^Moved \\d+ messages? to ${system} app`)),
    ).toBeVisible({
      timeout: 30_000,
    })
    await dialog.getByRole("button", { name: "Sign out of this browser" }).click()
    await expect(ben.page.getByRole("heading", { name: "Sign in" })).toBeVisible()

    await app.getByRole("button", { name: /Ann/ }).first().click()
    await expect(said(app, "written in the browser")).toBeVisible()
    await expect(app.getByRole("log").getByText("notes.txt")).toBeVisible()
    await write(app, "hello from the app")
    await expect(said(ann.page, "hello from the app")).toBeVisible()

    await device.kill()
    await write(ann.page, "sent while it was closed")
    if (update) device.update(update)
    app = await launch(problems)
    if (update) {
      const servers = () => performance.getEntriesByType("resource").map(({ name }) => name)
      const asked = async () => (await app.evaluate(servers)).join("\n")
      await expect.poll(asked).toContain("http://127.0.0.1:4610/api/v1/")
      expect(await asked()).not.toContain("http://localhost:4610")
      await expect(app.getByRole("link", { name: "Mail", exact: true })).toBeVisible()
    }
    await app.getByRole("button", { name: /Ann/ }).first().click()
    for (const text of [
      "written in the browser",
      "hello from the app",
      "sent while it was closed",
    ]) {
      await expect(said(app, text)).toBeVisible()
    }
    if (android) {
      screen("chat")
      await app.getByRole("textbox", { name: "Message", exact: true }).click()
      await app.waitForTimeout(1500)
      screen("keyboard")
      const back = () => spawnSync("adb", ["shell", "input", "keyevent", "KEYCODE_BACK"])
      const keyboard = spawnSync("adb", ["shell", "dumpsys", "input_method"]).stdout
      if (keyboard.includes("mInputShown=true")) back()
      // The phone's own back button goes from the conversation to the list, not out of the app.
      back()
      await expect(app.getByRole("searchbox", { name: "Search people and messages" })).toBeVisible()
    } else {
      // Closing only hides the window. Messages keep coming, and starting it again brings it back.
      // By title, because the app also has a helper window that always counts as visible.
      await app.getByRole("link", { name: "Settings" }).click()
      await app.getByRole("link", { name: "Notifications" }).click()
      await app.getByRole("switch", { name: "Notify me about new messages" }).click()
      await app.getByRole("link", { name: "Chats" }).click()
      await app.getByRole("button", { name: /Ann/ }).first().click()
      const visible = () =>
        powershell(`(Get-Process -Id ${running!.pid}).MainWindowTitle -eq "Whispr"`)
      expect(visible()).toBe("True")
      powershell(`(Get-Process -Id ${running!.pid}).CloseMainWindow()`)
      await expect.poll(visible).toBe("False")
      await write(ann.page, "sent to the tray")
      await expect(said(app, "sent to the tray")).toBeVisible()
      const second = spawn(file!)
      await new Promise((resolve) => second.once("exit", resolve))
      await expect.poll(visible).toBe("True")
    }

    // The file moved along, so it opens without the server.
    const stored = await app.evaluate(async () => {
      const { __TAURI_INTERNALS__: tauri } = window as unknown as {
        __TAURI_INTERNALS__: { invoke: (name: string, args: object) => Promise<string[]> }
      }
      return tauri.invoke("store_names", { prefix: "file:" })
    })
    expect(stored).toHaveLength(1)

    const database = device.database()
    expect(database.subarray(0, 15).toString()).toBe("SQLite format 3")
    for (const secret of ["written in the browser", "a file from before", "hello from the app"]) {
      expect(database.includes(secret)).toBe(false)
    }
    expect(problems).toEqual([])
  })
})
