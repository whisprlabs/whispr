import { expect, test, type Page } from "@playwright/test"
import {
  PASSWORD,
  authenticatorCode,
  openAccount,
  signUp,
  turnOnTwoStep,
  watch,
} from "./helpers.ts"

const dialog = (page: Page) => page.getByRole("dialog")
const signOut = async (page: Page) => {
  await page.getByRole("button", { name: "Sign out" }).click()
  await dialog(page).getByRole("button", { name: "Sign out" }).click()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
}
const main = (page: Page) => page.getByRole("navigation", { name: "Main" })

test("two-step sign-in asks for a code, and a recovery code gets past a lost phone", async ({
  browser,
}) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const problems: string[] = []
  watch(page, problems)
  await page.goto("/app/?new")
  const username = `nova_${Date.now().toString(36)}`
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Display name").fill("Nova")
  await page.getByLabel("Password").fill(PASSWORD)
  await page.getByRole("button", { name: "Create account" }).click()
  const recovery = (await page.getByRole("listitem").first().textContent())!
  await page.getByRole("button", { name: "I've saved them" }).click()

  await openAccount(page)
  await page.getByRole("button", { name: "Set up" }).click()
  await dialog(page).getByLabel("Your password").fill(PASSWORD)
  await dialog(page).getByLabel("Code from your").fill("000000")
  await dialog(page).getByRole("button", { name: "Turn on" }).click()
  await expect(dialog(page).getByRole("alert")).toContainText("doesn't match")
  await page.keyboard.press("Escape")
  const secret = await turnOnTwoStep(page)
  await signOut(page)

  const signIn = page.getByRole("button", { name: "Sign in", exact: true })
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Password").fill(PASSWORD)
  await expect(page.getByLabel("Code from your")).toHaveCount(0)
  await signIn.click()
  await expect(page.getByLabel("Code from your")).toBeFocused()
  // The next one, because setting up used the current one.
  await page.getByLabel("Code from your").fill(authenticatorCode(secret, 1))
  await signIn.click()
  await expect(main(page)).toBeVisible()

  await openAccount(page)
  await expect(page.getByText("It's on.")).toBeVisible()
  await signOut(page)
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Password").fill(PASSWORD)
  await signIn.click()
  await page.getByRole("button", { name: "Lost your authenticator?" }).click()
  await page.getByLabel("Username").fill(username)
  await page.getByLabel("Recovery code").fill(recovery)
  await page.getByLabel("New password").fill("a brand new password")
  await page.getByRole("button", { name: "Reset password" }).click()
  await expect(main(page)).toBeVisible()
  await openAccount(page)
  await expect(page.getByRole("button", { name: "Set up" })).toBeVisible()
  expect(problems).toEqual([])
})

test("a passkey is added, signs in, and is removed", async ({ browser }) => {
  const { page } = await signUp(browser, "Pax")
  const problems: string[] = []
  watch(page, problems)
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("WebAuthn.enable")
  const { authenticatorId } = await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })

  await openAccount(page)
  const add = async () => {
    await page.getByRole("button", { name: "Add a passkey" }).click()
    await dialog(page).getByLabel("Your password").fill(PASSWORD)
    await dialog(page).getByRole("button", { name: "Continue" }).click()
  }
  await add()
  const list = page.getByRole("list", { name: "Your passkeys" })
  await expect(list).toContainText("Works on localhost")
  await add()
  await expect(dialog(page)).toContainText("already a passkey")
  await page.keyboard.press("Escape")
  await signOut(page)

  await page.getByRole("button", { name: "Use a passkey" }).click()
  await expect(main(page)).toBeVisible()
  await openAccount(page)
  await page.getByRole("button", { name: /Remove passkey/ }).click()
  await dialog(page).getByRole("button", { name: "Remove passkey" }).click()
  await expect(list).toHaveCount(0)
  await signOut(page)
  await page.getByRole("button", { name: "Use a passkey" }).click()
  await expect(page.getByRole("alert")).toContainText("doesn't open an account")

  // Someone who can't show it's them gets nowhere.
  await devtools.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false })
  await page.getByRole("button", { name: "Use a passkey" }).click()
  await expect(page.getByRole("alert")).toContainText("No passkey was used")
  expect(problems).toEqual([])
})
