import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { connect, said, signUp, verify, watch, write } from "./helpers.ts"

const phone = { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true }

async function check(page: Page, where: string) {
  // Colours fade in over 150 ms, and half-faded text would fail the contrast rule.
  await page.waitForTimeout(250)
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  const found = violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`,
  )
  expect(found, where).toEqual([])
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `${where} scrolls sideways`).toBeLessThanOrEqual(0)
}

const PUBLIC = [
  "/",
  "/features",
  "/security",
  "/privacy",
  "/downloads",
  "/docs",
  "/transparency",
  "/guidelines",
  "/terms",
  "/disclosure",
  "/status",
  "/nothing-here",
]
for (const [size, options] of [
  ["desktop", {}],
  ["phone", phone],
] as const) {
  test(`public pages are accessible and fit on ${size}`, async ({ browser }) => {
    const page = await (await browser.newContext(options)).newPage()
    const problems: string[] = []
    watch(page, problems)
    for (const path of PUBLIC) {
      await page.goto(path)
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
      await check(page, path)
      for (const href of await page
        .locator("a[href^='/']")
        .evaluateAll((links) => links.map((link) => link.getAttribute("href")!))) {
        const known = PUBLIC.includes(href) || href.startsWith("/app/")
        expect(known, `${path} links to ${href}`).toBe(true)
      }
    }
    expect(problems).toEqual([])
  })
}

test("shared links show a picture, by its full address", async ({ request, baseURL }) => {
  for (const path of ["/", "/features", "/index.html"]) {
    const html = await (await request.get(path)).text()
    expect(html, path).toContain(`property="og:image" content="${baseURL}/preview.png"`)
  }
  const picture = await request.get("/preview.png")
  expect(picture.headers()["content-type"]).toBe("image/png")
  const bytes = await picture.body()
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630])
})

test("the example switches to what the server gets", async ({ page }) => {
  await page.goto("/")
  await page.locator("figure").scrollIntoViewIfNeeded()
  await expect(page.getByText("are you still up for saturday?")).toBeVisible()
  await page.getByRole("button", { name: "What the server gets" }).click()
  await expect(page.getByText("are you still up for saturday?")).toHaveCount(0)
  await expect(page.getByText(/152 characters/).first()).toBeVisible()
  await check(page, "server view")
})

for (const theme of ["dark", "light", "amoled"]) {
  test(`the app is accessible in the ${theme} theme`, async ({ browser }) => {
    const options = theme === "amoled" ? phone : {}
    const [mika, ren] = await Promise.all([
      signUp(browser, "Mika", options),
      signUp(browser, "Ren"),
    ])
    await verify(mika, ren)
    const { page } = mika
    const back = async () => {
      const button = page.getByRole("button", { name: "Back to conversations" })
      if (await button.isVisible()) await button.click()
    }
    await page.getByRole("link", { name: "Settings" }).click()
    await page.getByRole("link", { name: /Appearance/ }).click()
    await page.getByLabel("Theme").selectOption(theme)
    for (const section of [
      "Profile",
      "Account",
      "Mail",
      "Privacy",
      "Devices",
      "Notifications",
      "Appearance",
      "Data and",
      "Keyboard",
      "About",
    ]) {
      const up = page.getByRole("button", { name: "Back to settings" })
      if (await up.isVisible()) await up.click()
      await page
        .getByRole("navigation", { name: "Settings" })
        .getByRole("link", { name: section })
        .click()
      await check(page, `settings ${section}`)
      if (section === "Account") {
        await page.getByRole("button", { name: "Set up" }).click()
        await check(page, "setting up two-step sign-in")
        await page.keyboard.press("Escape")
      }
    }
    await page.getByRole("link", { name: /Chats/ }).click()
    await check(page, "empty list")
    await connect(mika, ren)
    await write(ren.page, "a message with `code`, **bold** and https://example.com")
    await expect(page.getByRole("log").getByText("a message with")).toBeVisible()
    await write(page, "```\nconst cat = true\n```")
    await check(page, "conversation")
    await page.getByRole("button", { name: "Details" }).click()
    await check(page, "details")
    await page.getByRole("button", { name: "Report" }).click()
    await check(page, "report")
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: "Close details" }).click()
    await back()
    await page.getByRole("link", { name: "Contacts" }).click()
    await expect(page.getByRole("button", { name: /Ren/ }).first()).toBeVisible()
    await check(page, "contacts")
    await page.getByRole("button", { name: "Share your name" }).click()
    await check(page, "qr code")
    await page.keyboard.press("Escape")
    await page.getByRole("link", { name: "Mail", exact: true }).click()
    await check(page, "no mail")
    await page.getByRole("button", { name: "Write a mail" }).click()
    await page.getByLabel("To", { exact: true }).fill("re")
    await page
      .getByRole("list", { name: "Matching contacts" })
      .getByRole("button", { name: /Ren/ })
      .click()
    await page.getByLabel("Subject").fill("Checking this")
    await check(page, "writing mail")
    await page.getByRole("button", { name: "Send mail" }).click()
    await expect(page.getByRole("heading", { name: "Checking this" })).toBeVisible()
    await check(page, "reading mail")
    await page.getByRole("button", { name: "Mail options" }).click()
    await page.getByRole("menuitem", { name: "Delete" }).click()
    await check(page, "deleting mail")
  })
}

test("a phone goes from list to conversation and back", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika", phone), signUp(browser, "Ren")])
  await connect(mika, ren)
  const { page } = mika
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden()
  await page.getByRole("button", { name: "Back to conversations" }).tap()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
  await page.getByRole("button", { name: /Ren/ }).tap()
  await expect(said(page, "hi there")).toBeVisible()
  const small = await page.locator("button:visible, a:visible").evaluateAll((all) =>
    all
      .map((el) => ({
        name: el.getAttribute("aria-label") ?? el.textContent,
        box: el.getBoundingClientRect(),
      }))
      .filter(({ box }) => box.height > 0 && (box.height < 44 || box.width < 44))
      .map(({ name, box }) => `${name} ${box.width}x${box.height}`),
  )
  expect(small).toEqual([])
})

test("a conversation can be started and used with the keyboard alone", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  const { page } = mika
  await page.keyboard.press("Alt+n")
  await page.keyboard.type(ren.username)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible()
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab")
    if (await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA")) break
  }
  await page.keyboard.type("no mouse here")
  await page.keyboard.press("Enter")
  await expect(said(page, "no mouse here")).toBeVisible()
  await page.keyboard.press("Control+k")
  await expect(page.getByLabel("Search people and messages")).toBeFocused()
})
