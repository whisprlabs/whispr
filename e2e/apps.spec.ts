import { expect, test, type BrowserContext } from "@playwright/test"
import { PASSWORD, connect, said, signUp } from "./helpers.ts"

const installer = (file: string) => ({ file, size: 8_400_000, sha256: "ab".repeat(32) })
const offer = (context: BrowserContext) =>
  context.route("**/files/apps.json", (route) =>
    route.fulfill({
      json: {
        version: "1.2.3",
        windows: installer("whispr-1.2.3.exe"),
        android: installer("whispr-1.2.3.apk"),
      },
    }),
  )

test("the download page lists what this server offers, and says so when it's nothing", async ({
  page,
  context,
}) => {
  await page.goto("/downloads")
  await expect(page.getByText("This server doesn't offer the apps.")).toBeVisible()
  await offer(context)
  await page.reload()
  await expect(page.getByRole("link", { name: "Download for Windows" })).toHaveAttribute(
    "href",
    "http://localhost:4610/files/whispr-1.2.3.exe",
  )
  await expect(page.getByRole("link", { name: "Download for Android" })).toBeVisible()
  await expect(page.getByText("Version 1.2.3").first()).toBeVisible()
})

test("a browser suggests the app, moves everything to another device, and can sign out", async ({
  browser,
}) => {
  const ann = await signUp(browser, "Ann")
  const ben = await signUp(browser, "Ben", {
    userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140",
  })
  await connect(ann, ben, "from before")
  await offer(ben.page.context())
  await ben.page.reload()
  await ben.page.getByRole("button", { name: "Move to the app" }).click()
  const dialog = ben.page.getByRole("dialog")
  await expect(dialog.getByRole("link", { name: /Download for Windows/ })).toBeVisible()
  await expect(dialog.getByText("Waiting for your other device.")).toBeVisible()

  const second = await (await browser.newContext()).newPage()
  await second.goto("/app/")
  await second.getByLabel("Username").fill(ben.username)
  await second.getByLabel("Password").fill(PASSWORD)
  await second.getByRole("button", { name: "Sign in" }).click()
  await expect(dialog.getByText((await second.locator("output").textContent())!)).toBeVisible()
  await dialog.getByRole("button", { name: "Codes match, move" }).click()
  await expect(dialog.getByText(/^Moved \d+ message/)).toBeVisible({ timeout: 30_000 })
  await second.getByRole("button", { name: /Ann/ }).first().click()
  await expect(said(second, "from before")).toBeVisible()

  await dialog.getByRole("button", { name: "Sign out of this browser" }).click()
  await expect(ben.page.getByRole("heading", { name: "Sign in" })).toBeVisible()
  await expect(said(second, "from before")).toBeVisible()
})

test("the suggestion stays away once dismissed", async ({ browser }) => {
  const ann = await signUp(browser, "Ann", {
    userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140",
  })
  await offer(ann.page.context())
  await ann.page.reload()
  await ann.page.getByRole("button", { name: "Don't suggest this again" }).click()
  await expect(ann.page.getByText("Keep your messages for good")).toBeHidden()
  await ann.page.reload()
  await expect(ann.page.getByRole("navigation", { name: "Main" })).toBeVisible()
  await expect(ann.page.getByText("Keep your messages for good")).toBeHidden()
})
