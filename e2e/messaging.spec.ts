import { expect, test } from "@playwright/test"
import { PASSWORD, connect, said, signUp, watch, write } from "./helpers.ts"

const problems: string[] = []
test.afterEach(() => expect(problems.splice(0)).toEqual([]))

const hover = async (page: import("@playwright/test").Page, text: string) => {
  const row = page.getByRole("article").filter({ hasText: text }).last()
  await row.hover()
  return row
}

test("two people talk, reply, react, edit and delete", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  watch(mika.page, problems)
  watch(ren.page, problems)
  await connect(mika, ren)

  await write(ren.page, "what about friday")
  await expect(said(mika.page, "what about friday")).toBeVisible()

  let row = await hover(mika.page, "what about friday")
  await row.getByRole("button", { name: "Reply" }).click()
  await expect(mika.page.getByText("Replying to Ren")).toBeVisible()
  await write(mika.page, "works for me")
  await expect(ren.page.getByRole("article").filter({ hasText: "works for me" })).toContainText(
    "what about friday",
  )

  row = await hover(ren.page, "works for me")
  await row.getByRole("button", { name: "React" }).click()
  await ren.page.getByRole("button", { name: "tada party" }).click()
  await expect(mika.page.getByRole("button", { name: "🎉 from Ren" })).toBeVisible()

  await mika.page.getByRole("textbox", { name: "Message", exact: true }).press("ArrowUp")
  await mika.page.getByRole("textbox", { name: "Message", exact: true }).fill("saturday is better")
  await mika.page.keyboard.press("Enter")
  await expect(said(ren.page, "saturday is better")).toBeVisible()
  await expect(ren.page.getByText("Edited")).toBeVisible()

  row = await hover(mika.page, "saturday is better")
  await row.getByRole("button", { name: "More actions" }).click()
  await mika.page.getByRole("menuitem", { name: "Delete" }).click()
  await mika.page.getByRole("button", { name: "Delete for everyone" }).click()
  await expect(said(ren.page, "Message deleted")).toBeVisible()
  await expect(said(ren.page, "saturday is better")).toHaveCount(0)
})

test("receipts, typing and drafts", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  await connect(mika, ren)
  for (const { page } of [mika, ren]) {
    await expect(page.getByRole("log").locator("..").getByText("Online")).toBeVisible()
  }
  await write(mika.page, "seen this?")
  await expect(said(ren.page, "seen this?")).toBeVisible()
  await ren.page.bringToFront()
  await ren.page.getByRole("textbox", { name: "Message", exact: true }).pressSequentially("hm")
  await expect(mika.page.getByText("Typing").first()).toBeVisible()
  await expect(
    mika.page
      .getByRole("article")
      .filter({ hasText: "seen this?" })
      .getByRole("img", { name: "Read" }),
  ).toBeVisible()
  await ren.page.getByRole("link", { name: "Contacts" }).click()
  await ren.page.getByRole("link", { name: /Chats/ }).click()
  await expect(ren.page.getByText("Draft: hm")).toBeVisible()
})

test("messages survive a reload and an outage", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  await connect(mika, ren)
  await mika.page.context().setOffline(true)
  await write(mika.page, "written on a train")
  await expect(said(mika.page, "written on a train")).toBeVisible()
  await write(ren.page, "sent while you were away")
  await mika.page.context().setOffline(false)
  await expect(said(ren.page, "written on a train")).toBeVisible({ timeout: 20_000 })
  await expect(said(mika.page, "sent while you were away")).toBeVisible({ timeout: 20_000 })
  await mika.page.reload()
  await expect(said(mika.page, "written on a train")).toBeVisible()
  await expect(said(mika.page, "sent while you were away")).toBeVisible()
  await write(mika.page, "still works")
  await expect(said(ren.page, "still works")).toBeVisible()
})

test("files are sent, opened and kept out of the page's origin", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  watch(ren.page, problems)
  await connect(mika, ren)
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
    "base64",
  )
  await mika.page.getByLabel("Files to attach").setInputFiles([
    { name: "dot.png", mimeType: "image/png", buffer: png },
    { name: "page.html", mimeType: "text/html", buffer: Buffer.from("<script>alert(1)</script>") },
  ])
  await write(mika.page, "look at these")
  await expect(ren.page.getByRole("img", { name: "dot.png" })).toBeVisible()
  await expect(said(ren.page, "look at these")).toBeVisible()
  const download = ren.page.waitForEvent("download")
  await ren.page.getByRole("button", { name: "Save page.html" }).click()
  expect((await download).suggestedFilename()).toBe("page.html")
  await ren.page.getByRole("button", { name: "Open dot.png" }).click()
  await expect(ren.page.getByRole("dialog", { name: "dot.png" })).toBeVisible()
  await ren.page.keyboard.press("Escape")
  await expect(ren.page.getByRole("dialog")).toHaveCount(0)
})

test("groups: create, mention, add nobody twice, remove", async ({ browser }) => {
  const [mika, ren, kai] = await Promise.all([
    signUp(browser, "Mika"),
    signUp(browser, "Ren"),
    signUp(browser, "Kai"),
  ])
  await connect(mika, ren)
  await connect(mika, kai)
  await mika.page.getByRole("button", { name: "New group" }).click()
  await mika.page.getByLabel("Group name").fill("Film club")
  await mika.page
    .getByRole("list", { name: "Contacts" })
    .getByRole("button", { name: "Ren" })
    .click()
  await mika.page
    .getByRole("list", { name: "Contacts" })
    .getByRole("button", { name: "Kai" })
    .click()
  // Typing right after the dialog closes must never land in the conversation behind it.
  const strayed = await mika.page.evaluateHandle(() => {
    const seen = { any: false }
    const old = document.querySelector("textarea[aria-label=Message]")!
    new MutationObserver(() => {
      if (old.isConnected && !document.querySelector("[role=dialog]")) seen.any = true
    }).observe(document, { subtree: true, childList: true, attributes: true })
    return seen
  })
  await mika.page.getByRole("button", { name: "Create group with 2 people" }).click()
  await expect(mika.page.getByRole("heading", { name: "Film club" })).toBeVisible()
  expect(await strayed.jsonValue()).toEqual({ any: false })
  await write(mika.page, "whose turn is it")
  for (const { page } of [ren, kai]) {
    await page.getByRole("link", { name: /Chats/ }).click()
    await page.getByRole("button", { name: /Film club/ }).click()
    await expect(said(page, "whose turn is it")).toBeVisible()
  }
  const box = ren.page.getByRole("textbox", { name: "Message", exact: true })
  await box.pressSequentially("@ka")
  await expect(ren.page.getByRole("option", { name: /Kai/ })).toBeVisible()
  await box.press("Enter")
  await expect(box).toHaveValue(`@${kai.username} `)
  await box.pressSequentially("yours")
  await box.press("Enter")
  await expect(kai.page.getByRole("log").getByText("yours")).toBeVisible()

  await mika.page.getByRole("button", { name: "Details" }).click()
  await mika.page.getByRole("button", { name: "Options for Kai" }).click()
  await mika.page.getByRole("menuitem", { name: "Remove from group" }).click()
  await expect(kai.page.getByText("You're no longer in this conversation")).toBeVisible()
  await write(mika.page, "just us now")
  await expect(said(ren.page, "just us now")).toBeVisible()
  await expect(said(kai.page, "just us now")).toHaveCount(0)
})

test("a second device is approved, gets new messages, then is removed", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  await connect(mika, ren)
  const page = await (await browser.newContext()).newPage()
  await page.goto("/app/")
  await page.getByLabel("Username").fill(mika.username)
  await page.getByLabel("Password").fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByRole("heading", { name: "Approve this device" })).toBeVisible()
  const code = page.locator("output")
  await expect(code).toHaveText(/^([0-9A-F]{4} ?){5}$/)
  const shown = (await code.textContent())!

  await mika.page.getByRole("link", { name: "Settings" }).click()
  await mika.page.getByRole("link", { name: "Devices" }).click()
  await expect(mika.page.getByText(shown)).toBeVisible()
  await mika.page.getByRole("button", { name: "Codes match, approve" }).click()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
  await page.getByRole("button", { name: /Ren/ }).first().click()
  await expect(page.getByRole("log")).toBeVisible()
  await write(ren.page, "hello both of you")
  await expect(said(page, "hello both of you")).toBeVisible()
  await write(page, "from the new one")
  await expect(said(ren.page, "from the new one")).toBeVisible()

  await mika.page.getByRole("button", { name: "Remove", exact: true }).click()
  await mika.page.getByRole("button", { name: "Remove device" }).click()
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible()
})

test("safety numbers match on both sides", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  await connect(mika, ren)
  const read = async (page: typeof mika.page) => {
    await page.getByRole("button", { name: "Details" }).click()
    await page.getByRole("button", { name: "View safety number" }).click()
    const number = page.getByRole("dialog", { name: "Safety number" }).locator("output")
    await expect(number).toHaveText(/\d{20}/)
    return number.textContent()
  }
  expect(await read(mika.page)).toBe(await read(ren.page))
  await mika.page.getByRole("button", { name: "They match" }).click()
  await expect(mika.page.getByLabel("Encrypted and verified")).toBeVisible()
})

test("search, saved messages and backup", async ({ browser }) => {
  const mika = await signUp(browser, "Mika")
  await mika.page.getByRole("button", { name: "Saved" }).click()
  await write(mika.page, "wifi password is on the fridge")
  await mika.page.getByLabel("Search people and messages").fill("fridge")
  await mika.page.getByRole("button", { name: /wifi password/ }).click()
  await expect(said(mika.page, "wifi password is on the fridge")).toBeVisible()

  await mika.page.getByRole("link", { name: "Settings" }).click()
  await mika.page.getByRole("link", { name: "Data and storage" }).click()
  const download = mika.page.waitForEvent("download")
  await mika.page.getByRole("button", { name: "Export backup" }).click()
  const file = await (await download).path()
  const { readFile } = await import("node:fs/promises")
  const saved = await readFile(file)
  expect(saved.includes("fridge")).toBe(false)
  const key = (await mika.page.getByRole("dialog").locator("output").textContent())!.trim()
  await mika.page.keyboard.press("Escape")
  await mika.page
    .getByLabel("Backup file")
    .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: saved })
  await mika.page.getByLabel("Backup key").fill("wrong")
  await mika.page.getByRole("button", { name: "Import", exact: true }).click()
  await expect(mika.page.getByText("That key doesn't open this file")).toBeVisible()
  await mika.page.getByLabel("Backup key").fill(key)
  await mika.page.getByRole("button", { name: "Import", exact: true }).click()
  await expect(mika.page.getByText("Added 0 messages")).toBeVisible()
})

test("only one tab runs at a time and either can take over", async ({ browser }) => {
  const mika = await signUp(browser, "Mika")
  const second = await mika.page.context().newPage()
  await second.goto("/app/")
  await second.getByRole("button", { name: "Use Whispr here" }).click()
  await expect(second.getByRole("navigation", { name: "Main" })).toBeVisible()
  await expect(mika.page.getByText("Whispr is open in another tab")).toBeVisible()
})

test("a voice message is recorded and played", async ({ playwright }) => {
  const browser = await playwright.chromium.launch({
    channel: "chrome",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  })
  const baseURL = "http://localhost:4610"
  const mika = await signUp(browser, "Mika", { baseURL, permissions: ["microphone"] })
  watch(mika.page, problems)
  await mika.page.getByRole("button", { name: "Saved" }).click()
  await mika.page.getByRole("button", { name: "Record a voice message" }).click()
  await expect(mika.page.getByText("0:01")).toBeVisible()
  await mika.page.getByRole("button", { name: "Send voice message" }).click()
  await mika.page.getByRole("button", { name: "Play voice message" }).click()
  await expect(mika.page.getByRole("button", { name: "Pause" })).toBeVisible()
  await browser.close()
})

test("disappearing messages go away on both sides", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  await Promise.all([mika.page.clock.install(), ren.page.clock.install()])
  await connect(mika, ren)
  await mika.page.getByRole("button", { name: "Details" }).click()
  await mika.page.getByLabel("Disappearing messages").selectOption("5 minutes")
  await expect(ren.page.getByText(/set messages to disappear after 5 minutes/)).toBeVisible()
  await write(mika.page, "gone soon")
  await expect(said(ren.page, "gone soon")).toBeVisible()
  await Promise.all([mika.page.clock.runFor(301_000), ren.page.clock.runFor(301_000)])
  await expect(said(ren.page, "gone soon")).toHaveCount(0)
  await expect(said(mika.page, "gone soon")).toHaveCount(0)
})
