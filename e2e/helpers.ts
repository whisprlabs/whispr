import {
  expect,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from "@playwright/test"
import { readFileSync } from "node:fs"
import { codeAt } from "../apps/server/src/two-step.ts"
import { connect as database } from "../packages/database/src/index.ts"

export const PASSWORD = "correct horse battery"
let count = 0
export const uniqueName = (base: string) =>
  `${base}_${Date.now().toString(36).slice(-5)}${(count++).toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`

export interface Person {
  page: Page
  username: string
  name: string
}

/** Fails the test on any console error or blocked resource, wherever it happens. */
export function watch(page: Page, problems: string[]) {
  page.on("pageerror", (error) => problems.push(error.message))
  page.on("console", (message) => {
    // Chrome logs every 4xx answer as an error, and some tests cause those on purpose.
    const expected = /Failed to load resource/.test(message.text())
    // Reaching into a frame without scripts logs this too, so a test has to look for it first.
    const ours = /^Blocked script execution in 'about:srcdoc'/.test(message.text())
    if (message.type() === "error" && !expected && !ours) problems.push(message.text())
  })
}

export async function signUp(
  browser: Browser,
  name: string,
  options: BrowserContextOptions = {},
  username = uniqueName(name.toLowerCase()),
): Promise<Person> {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  await page.goto("/app/?new")
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Display name").fill(name)
  await page.getByLabel("Password").fill(PASSWORD)
  await page.getByRole("button", { name: "Create account" }).click()
  await page.getByRole("button", { name: "I've saved them" }).click()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
  return { page, username, name }
}

/** Gives the badge that mail needs, as an admin would. */
export async function verify(...people: Person[]) {
  const { pool } = database(readFileSync(".data/e2e/database-url", "utf8"))
  const names = people.map(({ username }) => username)
  await pool.query("update users set verified = true where username = any($1)", [names])
  await pool.end()
  await Promise.all(people.map(({ page }) => page.reload()))
}

/** A code is worked out just after its box appears, so reading at once can find it empty. */
export async function shownCode(where: Page | Locator) {
  const output = where.locator("output")
  await expect(output).toHaveText(/\S/)
  return (await output.textContent())!.trim()
}

export async function write(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(text)
  await page.getByRole("button", { name: "Send", exact: true }).click()
}

export const said = (page: Page, text: string) =>
  page.getByRole("log").getByText(text, { exact: true })

/** Leaves both people with the conversation open and accepted. */
export async function connect(from: Person, to: Person, hello = "hi there") {
  await from.page.getByRole("button", { name: "New message" }).first().click()
  await from.page.getByLabel("Username").fill(to.username)
  await from.page.getByRole("button", { name: "Start conversation" }).click()
  await write(from.page, hello)
  await to.page.getByRole("link", { name: /Requests/ }).click()
  await to.page
    .getByRole("button", { name: new RegExp(from.name) })
    .first()
    .click()
  await to.page.getByRole("button", { name: "Accept" }).click()
  await expect(said(to.page, hello)).toBeVisible()
}

/** What an authenticator app shows, now or some steps of 30 seconds later. */
export const authenticatorCode = (secret: string, later = 0) =>
  codeAt(secret, Math.floor(Date.now() / 30_000) + later)

export async function openAccount(page: Page) {
  await page.getByRole("link", { name: "Settings" }).click()
  await page.getByRole("navigation", { name: "Settings" }).getByText("Account").click()
}

/** Returns the secret an authenticator app would keep. Uses up the current code. */
export async function turnOnTwoStep(page: Page) {
  await openAccount(page)
  await page.getByRole("button", { name: "Set up" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("img", { name: /QR code/ })).toBeVisible()
  const key = await dialog.getByLabel("Key", { exact: true }).textContent()
  const secret = key!.replaceAll(" ", "")
  await dialog.getByLabel("Your password").fill(PASSWORD)
  await dialog.getByLabel("Code from your").fill(authenticatorCode(secret))
  await dialog.getByRole("button", { name: "Turn on" }).click()
  await expect(page.getByText("It's on.")).toBeVisible()
  return secret
}
