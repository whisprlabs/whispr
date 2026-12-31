/**
 * Drives the real Windows app. Build it for the test server first, then point WHISPR_APP at it:
 * WHISPR_SERVER=http://localhost:4610 WHISPR_APP_ID=org.whisprlabs.test pnpm --filter @whispr/native app
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium, expect, test, type Page } from "@playwright/test"
import { PASSWORD, connect, said, signUp, watch, write } from "./helpers.ts"

const exe = process.env.WHISPR_APP
const PORT = 9333
const folders = [process.env.APPDATA, process.env.LOCALAPPDATA].map((root) =>
  join(root ?? "", "org.whisprlabs.test"),
)
let running: ChildProcess | undefined

async function launch(problems: string[]): Promise<Page> {
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
  }
  running = spawn(exe!, { env })
  let page: Page | undefined
  await expect(async () => {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
    page = browser
      .contexts()[0]!
      .pages()
      .find((p) => p.url().startsWith("https://tauri.localhost"))
    expect(page).toBeDefined()
  }).toPass({ timeout: 20_000 })
  watch(page!, problems)
  return page!
}
async function quit() {
  const gone = new Promise((resolve) => running?.once("exit", resolve))
  if (running?.kill()) await gone
  running = undefined
}
const powershell = (command: string) =>
  spawnSync("powershell", ["-NoProfile", "-Command", command]).stdout.toString().trim()
const forget = () => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 20 })
}

// A recording can't be saved for an app that gets killed halfway.
test.use({ trace: "off" })

test.describe("the Windows app", () => {
  test.skip(!exe || !existsSync(exe), "WHISPR_APP isn't set")
  test.beforeAll(forget)
  test.afterAll(async () => {
    await quit()
    forget()
  })

  test("takes over from the browser and keeps everything after a restart", async ({ browser }) => {
    test.setTimeout(120_000)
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

    let app = await launch(problems)
    await app.getByLabel("Username").fill(ben.username)
    await app.getByLabel("Password").fill(PASSWORD)
    await app.getByRole("button", { name: "Sign in" }).click()
    const code = await app.locator("output").textContent()

    await ben.page.getByRole("link", { name: "Settings" }).click()
    await ben.page.getByRole("link", { name: "Data and storage" }).click()
    await ben.page.getByRole("button", { name: "Move to an app" }).click()
    const dialog = ben.page.getByRole("dialog")
    await expect(dialog.getByText("Windows app")).toBeVisible()
    await expect(dialog.getByText(code!)).toBeVisible()
    await dialog.getByRole("button", { name: "Codes match, move" }).click()
    await expect(dialog.getByText(/^Moved \d+ messages? to Windows app/)).toBeVisible({
      timeout: 30_000,
    })
    await dialog.getByRole("button", { name: "Sign out of this browser" }).click()
    await expect(ben.page.getByRole("heading", { name: "Sign in" })).toBeVisible()

    await app.getByRole("button", { name: /Ann/ }).first().click()
    await expect(said(app, "written in the browser")).toBeVisible()
    await expect(app.getByRole("log").getByText("notes.txt")).toBeVisible()
    await write(app, "hello from the app")
    await expect(said(ann.page, "hello from the app")).toBeVisible()

    // Killed, not closed: what counts is what already reached the disk.
    await quit()
    await write(ann.page, "sent while it was closed")
    app = await launch(problems)
    await app.getByRole("button", { name: /Ann/ }).first().click()
    for (const text of [
      "written in the browser",
      "hello from the app",
      "sent while it was closed",
    ]) {
      await expect(said(app, text)).toBeVisible()
    }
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
    const second = spawn(exe!)
    await new Promise((resolve) => second.once("exit", resolve))
    await expect.poll(visible).toBe("True")

    // The file moved along, so it opens without the server.
    const stored = await app.evaluate(async () => {
      const { __TAURI_INTERNALS__: tauri } = window as unknown as {
        __TAURI_INTERNALS__: { invoke: (name: string, args: object) => Promise<string[]> }
      }
      return tauri.invoke("store_names", { prefix: "file:" })
    })
    expect(stored).toHaveLength(1)

    const database = readFileSync(join(folders[0]!, "whispr.db"))
    expect(database.subarray(0, 15).toString()).toBe("SQLite format 3")
    for (const secret of ["written in the browser", "a file from before", "hello from the app"]) {
      expect(database.includes(secret)).toBe(false)
    }
    expect(problems).toEqual([])
  })
})
