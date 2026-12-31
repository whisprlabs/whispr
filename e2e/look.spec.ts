import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { connect, said, signUp, watch, write } from "./helpers.ts"

const root = (page: Page, name: string) =>
  page.evaluate((key) => document.documentElement.style.getPropertyValue(key), name)
const openAppearance = async (page: Page) => {
  await page.getByRole("link", { name: "Settings" }).click()
  await page.getByRole("link", { name: /Appearance/ }).click()
}
/** Whether the browser really fetched a font, not only whether it was asked for. */
const loaded = (page: Page, family: string) =>
  expect
    .poll(() =>
      page.evaluate(
        (name) =>
          [...document.fonts].some(
            (face) => face.family.replaceAll('"', "") === name && face.status === "loaded",
          ),
        family,
      ),
    )
    .toBe(true)
const readable = async (page: Page, where: string) => {
  await page.waitForTimeout(900)
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`),
    where,
  ).toEqual([])
}

test("accent, font, emoji, bubbles and corners change, and stay", async ({ browser }) => {
  const { page } = await signUp(browser, "Mika")
  const problems: string[] = []
  watch(page, problems)
  await openAppearance(page)

  await page.getByRole("button", { name: "Teal" }).click()
  await expect.poll(() => root(page, "--brand")).toBe("#14b8a6")
  await expect(page.getByRole("button", { name: "Teal" })).toHaveAttribute("aria-pressed", "true")
  await page.getByLabel("Pick your own accent").fill("#3355ff")
  await expect.poll(() => root(page, "--brand")).not.toBe("#14b8a6")
  const own = await root(page, "--brand")

  for (const [value, family] of [
    ["geist", "Geist Variable"],
    ["nunito", "Nunito Variable"],
    ["atkinson", "Atkinson Hyperlegible Next Variable"],
    ["dyslexic", "OpenDyslexic"],
  ] as const) {
    await page.getByLabel("Font", { exact: true }).selectOption(value)
    await loaded(page, family)
  }
  for (const [value, family] of [
    ["google", "Noto Color Emoji"],
    ["twitter", "Twemoji"],
  ] as const) {
    await page.getByLabel("Emoji", { exact: true }).selectOption(value)
    await loaded(page, family)
  }
  // The tests never run on a Mac, and Apple's drawings only exist there.
  await expect(page.getByRole("option", { name: /Apple/ })).toBeDisabled()

  await page.getByLabel("Your bubbles").selectOption("solid")
  await page.getByLabel("Corners").selectOption("round")
  await page.reload()
  expect(await root(page, "--brand")).toBe(own)
  expect(await root(page, "--own")).toBe(own)
  expect(await root(page, "--corner")).toBe("1.7")
  await expect(page.getByLabel("Font", { exact: true })).toHaveValue("dyslexic")
  await expect(page.getByLabel("Emoji", { exact: true })).toHaveValue("twitter")
  await loaded(page, "Twemoji")
  expect(problems).toEqual([])
})

test("choices on the home page carry over to the app", async ({ page }) => {
  await page.goto("/")
  await page.getByLabel("Theme").selectOption("light")
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light")
  const before = await root(page, "--brand")
  await page.getByRole("button", { name: "Violet" }).click()
  // The colour changes a moment after the click, once its animation has started.
  await expect.poll(() => root(page, "--brand")).not.toBe(before)
  const picked = await root(page, "--brand")
  await readable(page, "home in light violet")
  await page.goto("/app/")
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible()
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light")
  expect(await root(page, "--brand")).toBe(picked)
})

test("hard accents stay readable in a real conversation", async ({ browser }) => {
  const [mika, ren] = await Promise.all([signUp(browser, "Mika"), signUp(browser, "Ren")])
  const { page } = mika
  await connect(mika, ren)
  await write(page, "look at `this` and **that** https://example.com")
  await write(ren.page, "nice")
  await expect(said(page, "nice")).toBeVisible()
  for (const [theme, accent, bubbles] of [
    ["light", "#eab308", "solid"],
    ["light", "#eab308", "outline"],
    ["dark", "#1e1b8b", "solid"],
    ["amoled", "#808080", "tint"],
  ]) {
    await page.evaluate(
      ([theme, accent, bubbles]) => {
        const stored = JSON.parse(
          localStorage.getItem("whispr-preferences") ?? '{"state":{},"version":0}',
        ) as { state: object }
        Object.assign(stored.state, { theme, accent, bubbles })
        localStorage.setItem("whispr-preferences", JSON.stringify(stored))
      },
      [theme, accent, bubbles],
    )
    await page.reload()
    await expect(said(page, "nice")).toBeVisible()
    await readable(page, `${theme} ${accent} ${bubbles}`)
  }
})

test("reduced motion stops everything, from the app and from the system", async ({ browser }) => {
  const moving = (page: Page) =>
    page.evaluate(() => document.getAnimations().map((animation) => animation.playState))
  const calm = await (await browser.newContext({ reducedMotion: "reduce" })).newPage()
  await calm.goto("/")
  await calm.locator("figure").scrollIntoViewIfNeeded()
  await expect(calm.getByText("are you still up for saturday?")).toBeVisible()
  expect(await moving(calm)).toEqual([])

  const { page } = await signUp(browser, "Mika")
  await openAppearance(page)
  await page.getByLabel("Reduce motion").click()
  await page.getByRole("button", { name: "Sky" }).click()
  await page.getByRole("link", { name: "Contacts" }).click()
  expect(await moving(page)).toEqual([])
})
