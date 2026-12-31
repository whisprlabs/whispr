import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { connect, PASSWORD, said, signUp, watch, write } from "./helpers.ts"

const dialog = (page: Page) => page.getByRole("dialog")
const openSettings = async (page: Page, section: string) => {
  await page.getByRole("link", { name: "Settings" }).click()
  await page.getByRole("navigation", { name: "Settings" }).getByText(section).click()
}

/** What an operator does on the server's command line. */
function promote(username: string) {
  const port = readFileSync(".data/e2e/postgres/postmaster.pid", "utf8").split("\n")[3]!.trim()
  execFileSync(process.execPath, ["apps/server/src/promote.ts", username], {
    env: {
      ...process.env,
      DATABASE_URL: `postgres://whispr:local-only@127.0.0.1:${port}/whispr`,
    },
  })
}

test("profile, privacy, password and codes can be changed", async ({ browser }) => {
  const { page, username } = await signUp(browser, "Mika")
  const problems: string[] = []
  watch(page, problems)

  await openSettings(page, "Profile")
  await page.getByLabel("Display name").fill("Mika Again")
  await page.getByLabel("Status").fill("reading")
  await page.getByRole("button", { name: "Save profile" }).click()
  await openSettings(page, "Privacy")
  await page.getByLabel("Who can message you").selectOption("contacts")
  await page.getByLabel("Typing indicator").click()
  await expect(page.getByLabel("Typing indicator")).not.toBeChecked()

  await page.reload()
  await expect(page.getByLabel("Who can message you")).toHaveValue("contacts")
  await expect(page.getByLabel("Typing indicator")).not.toBeChecked()
  await openSettings(page, "Profile")
  await expect(page.getByLabel("Display name")).toHaveValue("Mika Again")
  await expect(page.getByLabel("Status")).toHaveValue("reading")

  await openSettings(page, "Account")
  await page.getByLabel("Current password").fill("not my password")
  await page.getByLabel("New password").fill("a brand new password")
  await page.getByRole("button", { name: "Change password" }).click()
  await expect(page.getByLabel("Current password")).toHaveAttribute("aria-invalid", "true")
  await page.getByLabel("Current password").fill(PASSWORD)
  await page.getByRole("button", { name: "Change password" }).click()
  await expect(page.getByText("Password changed")).toBeVisible()

  await page.getByRole("button", { name: "Make new codes" }).click()
  await dialog(page).getByLabel("Your password").fill("a brand new password")
  await dialog(page).getByRole("button", { name: "Make codes" }).click()
  await expect(dialog(page).getByText("Your new recovery codes")).toBeVisible()
  await expect(dialog(page).getByRole("listitem")).toHaveCount(8)
  await page.keyboard.press("Escape")

  for (const section of ["Devices", "Notifications", "Data and storage", "Keyboard shortcuts"]) {
    await openSettings(page, section)
    await expect(page.getByRole("heading", { name: section })).toBeVisible()
  }

  await openSettings(page, "Account")
  await page.getByRole("button", { name: "Sign out" }).click()
  await dialog(page).getByRole("button", { name: "Sign out" }).click()
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Password").fill("a brand new password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()

  await openSettings(page, "Account")
  await page.getByRole("button", { name: "Delete account" }).click()
  await dialog(page).getByLabel("Your password").fill("a brand new password")
  await dialog(page).getByRole("button", { name: "Delete account" }).click()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Password").fill("a brand new password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("alert")).toBeVisible()
  expect(problems).toEqual([])
})

test("blocking stops messages until it is undone", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  await connect(mika, ren)
  await expect(mika.page.getByText("Online")).toHaveCount(1)
  await ren.page.getByRole("button", { name: "Details" }).click()
  await ren.page.getByRole("complementary").getByRole("button", { name: "Block" }).click()
  await dialog(ren.page).getByRole("button", { name: "Block", exact: true }).click()
  await expect(ren.page.getByText("Mika is blocked")).toBeVisible()

  await write(mika.page, "are you there?")
  await expect(mika.page.getByText("This person isn't accepting messages")).toBeVisible()
  await expect(mika.page.getByText("Online")).toHaveCount(0)
  await expect(said(ren.page, "are you there?")).toHaveCount(0)

  await ren.page.getByRole("link", { name: "Contacts" }).click()
  await ren.page.getByRole("button", { name: "Unblock" }).click()
  await expect(ren.page.getByRole("button", { name: "Unblock" })).toHaveCount(0)
})

test("a report reaches the admin page, and suspending signs the person out", async ({
  browser,
}) => {
  const [ren, mika, admin] = await Promise.all(
    ["Ren", "Mika", "Boss"].map((name) => signUp(browser, name)),
  )
  if (!ren || !mika || !admin) throw new Error("sign up failed")
  await connect(ren, mika, "buy my coins")
  await mika.page.getByRole("button", { name: "Details" }).click()
  await mika.page.getByRole("button", { name: "Report", exact: true }).click()
  await dialog(mika.page).getByLabel("Spam").check()
  await dialog(mika.page)
    .getByLabel(/Include their last/)
    .check()
  await dialog(mika.page)
    .getByRole("button", { name: /report/i })
    .last()
    .click()
  await expect(mika.page.getByText("Report sent")).toBeVisible()

  const { page } = admin
  const problems: string[] = []
  watch(page, problems)
  await page.goto("/admin/")
  await expect(page.getByText("This account isn't an administrator")).toBeVisible()
  promote(admin.username)
  await page.reload()
  await expect(page.getByText("Open reports")).toBeVisible()
  await page.getByRole("button", { name: "Reports" }).click()
  const report = page
    .getByRole("listitem")
    .filter({ hasText: `@${ren.username}` })
    .first()
  await expect(report).toContainText("buy my coins")
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])

  await report.getByRole("button", { name: "Suspend account" }).click()
  await dialog(page)
    .getByLabel(/Reason/)
    .fill("spam")
  await dialog(page).getByLabel("Your password").fill("wrong password")
  await dialog(page).getByRole("button", { name: "Suspend account" }).click()
  await expect(dialog(page).getByLabel("Your password")).toHaveAttribute("aria-invalid", "true")
  await dialog(page).getByLabel("Your password").fill(PASSWORD)
  await dialog(page).getByRole("button", { name: "Suspend account" }).click()
  await expect(report).toContainText("Resolved")
  await expect(ren.page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Accounts" }).click()
  await page.getByLabel("Username starts with").fill(ren.username)
  await page.getByRole("button", { name: "Restore" }).click()
  await dialog(page)
    .getByLabel(/Reason/)
    .fill("said sorry")
  await dialog(page).getByLabel("Your password").fill(PASSWORD)
  await dialog(page).getByRole("button", { name: "Restore account" }).click()
  await expect(page.getByRole("button", { name: "Suspend", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Audit log" }).click()
  await expect(page.getByText("said sorry")).toBeVisible()
  expect(problems).toEqual([])
})
