import { expect, test, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { connect, said, signUp, uniqueName, watch, write } from "./helpers.ts"

const dialog = (page: Page) => page.getByRole("dialog")
const openSettings = async (page: Page, section: string) => {
  await page.getByRole("link", { name: "Settings" }).click()
  await page.getByRole("navigation", { name: "Settings" }).getByText(section).click()
}

test("picture, username and appearance settings do what they say", async ({ browser }) => {
  const { page, username } = await signUp(browser, "Mika")
  const problems: string[] = []
  watch(page, problems)

  await openSettings(page, "Profile")
  await page.getByLabel("Profile picture file").setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: readFileSync("apps/web/public/icon-192.png"),
  })
  await expect(page.locator("main img[src^='blob:']").first()).toBeVisible()
  await page.getByRole("button", { name: "Remove", exact: true }).click()
  await expect(page.locator("main img[src^='blob:']")).toHaveCount(0)

  await openSettings(page, "Account")
  const renamed = uniqueName("renamed")
  await page.getByLabel("Username").fill(renamed)
  await page.getByRole("button", { name: "Change", exact: true }).click()
  await expect(page.getByText("Username changed")).toBeVisible()

  await openSettings(page, "Appearance")
  const rootSize = () => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)
  const before = parseFloat(await rootSize())
  await page.getByLabel("Text size").selectOption("1.3")
  await expect.poll(async () => parseFloat(await rootSize())).toBeGreaterThan(before)
  await page.getByLabel("Density").selectOption("compact")
  await page.getByLabel("Reduce motion").click()
  await page.reload()
  await expect(page.getByLabel("Text size")).toHaveValue("1.3")
  await expect(page.getByLabel("Density")).toHaveValue("compact")
  await expect(page.getByLabel("Reduce motion")).toBeChecked()

  await page.getByRole("link", { name: "Contacts" }).click()
  await page.getByRole("button", { name: "Share your name" }).click()
  await expect(dialog(page).getByRole("img", { name: `QR code for @${renamed}` })).toBeVisible()
  expect(renamed).not.toBe(username)
  expect(problems).toEqual([])
})

test("forward, pin, copy, mute, archive and leave", async ({ browser }) => {
  const [mika, ren, kai] = await Promise.all(
    ["Mika", "Ren", "Kai"].map((name) =>
      signUp(browser, name, { permissions: ["clipboard-read", "clipboard-write"] }),
    ),
  )
  if (!mika || !ren || !kai) throw new Error("sign up failed")
  const problems: string[] = []
  const { page } = mika
  watch(page, problems)
  await connect(mika, kai, "hi kai")
  await connect(mika, ren, "the train is at nine")
  const act = async (text: string, action: string) => {
    const article = page.getByRole("article").filter({ hasText: text })
    await article.hover()
    await article.getByRole("button", { name: "More actions" }).click()
    await page.getByRole("menuitem", { name: action, exact: true }).click()
  }

  await act("the train is at nine", "Copy text")
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("the train is at nine")
  await act("the train is at nine", "Pin")
  await expect(ren.page.getByRole("article").getByLabel("Pinned")).toBeVisible()
  await act("the train is at nine", "Unpin")
  await expect(ren.page.getByRole("article").getByLabel("Pinned")).toHaveCount(0)
  await act("the train is at nine", "Forward")
  await dialog(page).getByRole("button", { name: /Kai/ }).click()
  await expect(said(kai.page, "the train is at nine")).toBeVisible()
  await page.keyboard.press("Escape")

  const list = page.getByRole("region", { name: "Conversations" })
  const menu = async (action: string) => {
    await list.getByRole("button", { name: /Ren/ }).click({ button: "right" })
    await page.getByRole("menuitem", { name: action, exact: true }).click()
  }
  await menu("Mute")
  await expect(list.getByLabel("Muted")).toBeVisible()
  await menu("Pin to top")
  await expect(list.getByLabel("Pinned")).toBeVisible()
  await menu("Archive")
  await expect(list.getByRole("button", { name: /Ren/ })).toHaveCount(0)
  await list.getByRole("button", { name: "Archived" }).click()
  await menu("Move out of archive")
  await list.getByRole("button", { name: "All", exact: true }).click()
  await expect(list.getByRole("button", { name: /Ren/ })).toBeVisible()

  await page.getByRole("link", { name: "Contacts" }).click()
  await page.getByRole("button", { name: "Options for Ren" }).click()
  await page.getByRole("menuitem", { name: "Remove contact" }).click()
  await dialog(page).getByRole("button", { name: "Remove" }).click()
  await expect(page.getByRole("button", { name: "Options for Ren" })).toHaveCount(0)

  await page.getByRole("link", { name: /Chats/ }).click()
  await list.getByRole("button", { name: /Ren/ }).click()
  await write(page, "bye")
  await expect(said(ren.page, "bye")).toBeVisible()
  await page.getByRole("button", { name: "Details" }).click()
  await page.getByRole("complementary").getByRole("button", { name: "End conversation" }).click()
  await dialog(page).getByRole("button", { name: "End conversation" }).click()
  await expect(ren.page.getByRole("textbox", { name: "Message", exact: true })).toHaveCount(0)
  expect(problems).toEqual([])
})
