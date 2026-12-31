import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test"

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
    if (message.type() === "error" && !expected) problems.push(message.text())
  })
}

export async function signUp(
  browser: Browser,
  name: string,
  options: BrowserContextOptions = {},
): Promise<Person> {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  const username = uniqueName(name.toLowerCase())
  await page.goto("/app/?new")
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Display name").fill(name)
  await page.getByLabel("Password").fill(PASSWORD)
  await page.getByRole("button", { name: "Create account" }).click()
  await page.getByRole("button", { name: "I've saved them" }).click()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
  return { page, username, name }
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
