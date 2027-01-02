import { createServer, type Server } from "node:http"
import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { PASSWORD, openAccount, shownCode, signUp, verify, watch, type Person } from "./helpers.ts"

interface Sent {
  from: { email: string; name: string }
  to: string[]
  subject: string
  text: string
  html?: string
  attachments: { filename: string }[]
  headers: Record<string, string>
}

const problems: string[] = []
test.beforeEach(() => void (problems.length = 0))
test.afterEach(() => expect(problems).toEqual([]))

const openMail = (page: Page) =>
  page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Mail|Mail$/ })
    .click()
const list = (page: Page) => page.getByRole("region", { name: "Mail", exact: true })
async function compose(from: Person, to: string, subject: string, text: string) {
  await openMail(from.page)
  await from.page.getByRole("button", { name: "New mail" }).click()
  await from.page.getByLabel("To", { exact: true }).fill(to)
  await from.page.getByRole("button", { name: "Add", exact: true }).click()
  await from.page.getByLabel("Subject").fill(subject)
  await from.page.getByRole("textbox", { name: "Mail", exact: true }).fill(text)
}
const arrive = async (to: string, raw: string) => {
  const response = await fetch("http://localhost:4610/mail/outside", {
    method: "POST",
    headers: {
      authorization: "Bearer only-for-trying-whispr-on-this-computer",
      "x-mail-to": `${to}@mail.localhost`,
      "content-type": "message/rfc822",
    },
    body: raw,
  })
  return response.status
}

const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"))
const member = async (...args: Parameters<typeof signUp>) => {
  const person = await signUp(...args)
  await verify(person)
  return person
}

test("two people write, answer and delete mail", async ({ browser }) => {
  const [ann, ben] = await Promise.all([member(browser, "Ann"), member(browser, "Ben")])
  for (const { page } of [ann, ben]) watch(page, problems)

  await compose(ann, ben.username, "Trip plans", "Train at nine.\n\nhttps://example.org/tickets")
  await ann.page.getByLabel("Files to attach").setInputFiles({
    name: "map.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("turn left"),
  })
  await ann.page.getByRole("button", { name: "Send mail" }).click()
  await expect(ann.page.getByRole("heading", { name: "Trip plans" })).toBeVisible()

  await expect(
    ben.page.getByRole("navigation", { name: "Main" }).getByText("New", { exact: true }),
  ).toBeAttached()
  await openMail(ben.page)
  await list(ben.page)
    .getByRole("link", { name: /Ann.*Trip plans/ })
    .click()
  await expect(ben.page.getByText("End-to-end encrypted")).toBeVisible()
  await expect(
    ben.page.getByRole("article").getByRole("link", { name: "https://example.org/tickets" }),
  ).toBeVisible()
  const saving = ben.page.waitForEvent("download")
  await ben.page.getByRole("button", { name: "Save map.txt" }).click()
  expect((await saving).suggestedFilename()).toBe("map.txt")

  await ben.page.getByRole("textbox", { name: "Reply" }).fill("See you there")
  await ben.page.getByRole("button", { name: "Reply", exact: true }).click()
  await expect(ann.page.getByRole("article").getByText("See you there")).toBeVisible()

  await ben.page.reload()
  await expect(ben.page.getByRole("article").getByText("Train at nine.")).toBeVisible()
  await ben.page.getByRole("button", { name: "Mail options" }).click()
  await ben.page.getByRole("menuitem", { name: "Mark as unread" }).click()
  await expect(list(ben.page).getByText("Unread", { exact: true }).last()).toBeAttached()
  await list(ben.page)
    .getByRole("link", { name: /Trip plans/ })
    .click()
  await ben.page.getByRole("button", { name: "Mail options" }).click()
  await ben.page.getByRole("menuitem", { name: "Delete" }).click()
  await ben.page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await expect(ben.page.getByText("No mail yet")).toBeVisible()
  await expect(ann.page.getByRole("heading", { name: "Trip plans" })).toBeVisible()
})

test("a draft waits, and wrong recipients are explained", async ({ browser }) => {
  const ann = await member(browser, "Ann")
  watch(ann.page, problems)
  const { page } = ann
  await compose(ann, "someone@example.org", "Half written", "Not done")
  await expect(page.getByText("Turn on your own address")).toBeVisible()
  await page.getByLabel("To", { exact: true }).fill("nobody_has_this_name")
  await page.getByLabel("To", { exact: true }).press("Enter")
  await expect(page.getByText(/no.*(user|one|body)/i).first()).toBeVisible()
  await page.getByRole("link", { name: "Contacts" }).click()
  await openMail(page)
  await page.getByRole("button", { name: "New mail" }).click()
  await expect(page.getByLabel("Subject")).toHaveValue("Half written")
  await page.getByRole("button", { name: "Discard" }).click()
  await page.getByRole("button", { name: "New mail" }).click()
  await expect(page.getByLabel("Subject")).toHaveValue("")
})

test("normal email shows as sent or as text, with nothing loaded or run", async ({ browser }) => {
  const ann = await member(browser, "Ann")
  const { page, username } = ann
  watch(page, problems)
  const asked: string[] = []
  const logged: string[] = []
  page.on("console", (message) => {
    if (/Blocked|Refused|violates/i.test(message.text())) logged.push(message.text())
  })
  page.on("request", (request) => asked.push(request.url()))
  expect(await arrive(username, "Subject: Early\r\n\r\nhi")).toBe(404)

  await openMail(page)
  await page.getByRole("link", { name: "Get your own email address" }).click()
  await page.getByRole("switch", { name: "Use normal email" }).click()
  await expect(page.getByText(`${username}@mail.localhost`, { exact: true })).toBeVisible()

  const html = `<head><style>p{color:rgb(200, 0, 0);background:url(http://tracker.example/a.png)}@import "http://tracker.example/b.css";</style><link rel="preconnect" href="http://tracker.example"><meta http-equiv="refresh" content="0;url=http://evil.example/r"><title>t</title></head><body>
    <div style="display:none">hidden preview</div><h1>Your order</h1><p>It   is on
    its way.<br>Thanks</p><ul><li>Lamp</li></ul><script>document.title="run"</script>
    <img src="http://tracker.example/open.gif" onerror="document.title='run'" alt="Our logo">
    <a href="http://evil.example/x">https://bank.example</a><a href="javascript:alert(1)">Press</a>
    <img src="/favicon.ico" alt="Ours"><iframe src="http://evil.example/f"></iframe>
    <form action="http://evil.example/p"><input name="password"><button>Sign in</button></form>
    <p style="background:url('http://tracker.example/c.png')" onclick="document.title='run'">Bye</p>
    <div style="height:100vh">Tall</div>`
  const raw = `From: "Shop" <orders@shop.example>\r\nSubject: Order 12\r\nContent-Type: text/html\r\n\r\n${html}`
  expect(await arrive(`${username}+shop`, raw)).toBe(200)
  await openMail(page)
  await list(page)
    .getByRole("link", { name: /Shop.*Order 12/ })
    .click()
  const article = page.getByRole("article")
  const shown = () =>
    page.waitForFunction(() =>
      document.querySelector("iframe")?.contentDocument?.body?.textContent?.includes("Your order"),
    )
  await shown()
  await page.waitForTimeout(500)
  // The test recorder causes one in every frame without scripts. The mail itself must add none.
  expect(logged.length).toBeLessThanOrEqual(1)
  const letter = page.frameLocator('iframe[title="Mail from Shop"]')
  await expect(letter.getByRole("heading", { name: "Your order" })).toBeVisible()
  await expect(letter.getByText("It is on its way.")).toHaveCSS("color", "rgb(200, 0, 0)")
  await expect(letter.getByText("https://bank.example (evil.example)")).toHaveAttribute(
    "href",
    "http://evil.example/x",
  )
  await letter.getByText("Bye").click()
  await expect(letter.locator("script, link, iframe, input, button, [onerror]")).toHaveCount(0)
  await expect(letter.getByText("Press")).not.toHaveAttribute("href")
  await expect(page.getByText("Pictures from the web aren't shown")).toBeVisible()
  const popup = page.waitForEvent("popup")
  await page.context().route("http://evil.example/**", (route) => route.fulfill({ body: "there" }))
  await letter.getByText("https://bank.example").click()
  await (await popup).close()
  asked.length = 0
  await page.reload()
  await expect(letter.getByRole("heading", { name: "Your order" })).toBeVisible()
  expect((await page.locator("iframe").boundingBox())!.height).toBeLessThan(1000)

  await page.getByRole("button", { name: "Show as text" }).click()
  await expect(article).toContainText("Your order")
  const text = await article.innerText()
  expect(text).toContain("It is on its way.\nThanks\n\n- Lamp")
  expect(text).toContain("https://bank.example (http://evil.example/x)")
  expect(text).toContain("Our logo")
  for (const word of ["hidden preview", "color", "document", "javascript"]) {
    expect(text).not.toContain(word)
  }
  await expect(page.getByText("Normal email, not end-to-end encrypted")).toBeVisible()
  await expect(page.getByPlaceholder("Reply to orders@shop.example")).toBeVisible()
  expect(asked.filter((url) => /tracker|evil|bank/.test(url))).toEqual([])
  await expect(page).not.toHaveTitle("run")

  const dot =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
  const related = [
    'From: "Shop" <orders@shop.example>\r\nSubject: Logo\r\nContent-Type: multipart/related; boundary="b"\r\n',
    '--b\r\nContent-Type: text/html\r\n\r\n<h1>Ours</h1><img src="cid:logo@shop" alt="Logo">',
    `--b\r\nContent-Type: image/png\r\nContent-ID: <logo@shop>\r\nContent-Transfer-Encoding: base64\r\n\r\n${dot}\r\n--b--`,
  ].join("\r\n")
  expect(await arrive(username, related)).toBe(200)
  await list(page).getByRole("link", { name: /Logo/ }).click()
  const logo = page.frameLocator("iframe").getByRole("img", { name: "Logo" })
  await expect.poll(() => logo.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(1)
  await expect(page.getByText("Pictures from the web aren't shown")).toHaveCount(0)

  await page.getByRole("link", { name: "Settings" }).click()
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Mail" })
    .click()
  await page.getByRole("switch", { name: "Use normal email" }).click()
  await expect(page.getByText("You'd get")).toBeVisible()
  expect(await arrive(username, "Subject: Late\r\n\r\nhi")).toBe(404)
})

test("without the badge there is no mail to write", async ({ browser }) => {
  const { page } = await signUp(browser, "Zed")
  watch(page, problems)
  await openMail(page)
  await expect(page.getByText("Whispr Mail is for verified accounts")).toBeVisible()
  await expect(page.getByRole("button", { name: /New mail|Write a mail/ })).toHaveCount(0)
  await page.goto("/app/settings/mail")
  await expect(page.getByText("yours doesn't have the badge")).toBeVisible()
  await expect(page.getByRole("switch")).toHaveCount(0)
})

test.describe("the address that shows only mail", () => {
  // One process, because both tests share the stand-in's port.
  test.describe.configure({ mode: "default" })
  const MAIL = "http://mail.localhost:4610"
  const sent: Sent[] = []
  let refuse = false
  /** Stands in for the Worker and Cloudflare. Nothing leaves this computer. */
  let service: Server
  test.beforeAll(async () => {
    service = createServer((request, response) => {
      let body = ""
      request.on("data", (chunk: Buffer) => (body += chunk.toString()))
      request.on("end", () => {
        if (refuse) {
          return response
            .writeHead(422)
            .end(JSON.stringify({ code: "E_RECIPIENT_PLAN_RESTRICTED" }))
        }
        sent.push(JSON.parse(body) as Sent)
        response.end(JSON.stringify({ messageId: `out-${sent.length}@sender.example` }))
      })
    })
    await new Promise<void>((resolve) => service.listen(4611, "127.0.0.1", resolve))
  })
  test.afterAll(() => void service.close())

  test("keeps to mail and sends people to the main address for the rest", async ({ request }) => {
    const ask = async (host: string, path: string) => {
      const response = await request.get(`http://localhost:4610${path}`, {
        headers: { host },
        maxRedirects: 0,
      })
      const { location } = response.headers()
      return location ?? /<title>(.*)<\/title>/.exec(await response.text())?.[1]
    }
    const main = "localhost:4610"
    const mail = "mail.localhost:4610"
    expect(await ask(mail, "/")).toBe("Whispr Mail")
    expect(await ask(mail, "/mail/new")).toBe("Whispr Mail")
    expect(await ask(mail, "/settings/devices")).toBe("Whispr Mail")
    expect(await ask(mail, "/app/?new")).toBe("http://localhost:4610/app/?new")
    expect(await ask(mail, "/admin/")).toBe("http://localhost:4610/admin/")
    expect(await ask(mail, "/privacy")).toBe("http://localhost:4610/privacy")
    expect(await ask(main, "/mail/")).toBe(MAIL)
    expect(await ask(main, "/app/mail")).toBe("Whispr")
  })

  test("is an inbox that writes to and hears from anyone", async ({ browser }, info) => {
    const ann = await member(browser, "Ann")
    watch(ann.page, problems)
    await ann.page.goto("/app/settings/mail")
    await ann.page.getByRole("switch", { name: "Use normal email" }).click()
    await expect(ann.page.getByRole("link", { name: /Open your inbox/ })).toHaveAttribute(
      "href",
      MAIL,
    )

    const context = await browser.newContext()
    const page = await context.newPage()
    watch(page, problems)
    await page.goto(MAIL)
    await expect(page.getByRole("button", { name: "Create an account" })).toHaveCount(0)
    await settled(page)
    await page.screenshot({ path: info.outputPath("sign-in.png") })
    await page.getByLabel("Username").fill(ann.username)
    await page.getByLabel("Password").fill(PASSWORD)
    await page.getByRole("button", { name: "Sign in" }).click()
    await shownCode(page)
    await ann.page.goto("/app/settings/devices")
    await expect(ann.page.getByText(/^Whispr Mail, Chrome on/)).toBeVisible()
    await ann.page.getByRole("button", { name: "Codes match, approve" }).click()

    await expect(page.getByText("No mail yet")).toBeVisible()
    await expect(page).toHaveURL(`${MAIL}/mail`)
    await expect(page).toHaveTitle("Whispr Mail")
    const main = page.getByRole("navigation", { name: "Main" })
    for (const name of ["Contacts", "Requests"]) {
      await expect(main.getByRole("link", { name })).toHaveCount(0)
    }

    await main.getByRole("link", { name: "Write" }).click()
    await page.getByLabel("To", { exact: true }).fill("friend@gmail.con")
    await page.getByLabel("To", { exact: true }).press("Enter")
    await expect(page.getByText("Did you mean friend@gmail.com?")).toBeVisible()
    await settled(page)
    await page.screenshot({ path: info.outputPath("typo.png") })
    await page.getByRole("button", { name: "Yes, use that" }).click()
    await page.getByRole("button", { name: "Remove friend@gmail.com" }).click()
    await page.getByLabel("To", { exact: true }).fill("Friend@example.org")
    await page.getByLabel("To", { exact: true }).press("Enter")
    await expect(page.getByText("Normal email, not end-to-end encrypted")).toBeVisible()
    await page.getByLabel("To", { exact: true }).fill("not@right")
    await page.getByLabel("To", { exact: true }).press("Enter")
    await expect(page.getByText("isn't an email address")).toBeVisible()
    await page.getByLabel("To", { exact: true }).fill("")
    await page.getByLabel("Subject").fill("Lunch")
    await page.getByRole("textbox", { name: "Mail", exact: true }).fill("Noon at the corner?")
    await page.getByLabel("Files to attach").setInputFiles({
      name: "menu.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("soup"),
    })
    await settled(page)
    await page.screenshot({ path: info.outputPath("write.png") })
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze()
      ).violations,
    ).toEqual([])
    refuse = true
    await page.getByRole("button", { name: "Send mail" }).click()
    await expect(page.getByText("can't write to that address yet")).toBeVisible()
    refuse = false
    await page.getByRole("button", { name: "Send mail" }).click()
    await expect(page.getByRole("heading", { name: "Lunch" })).toBeVisible()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      from: { email: `${ann.username}@mail.localhost`, name: "Ann" },
      to: ["Friend@example.org"],
      subject: "Lunch",
      attachments: [{ filename: "menu.txt" }],
    })

    const answer = [
      "From: Friend <friend@example.org>",
      "Message-ID: <in-1@example.org>",
      "In-Reply-To: <out-1@sender.example>",
      "Subject: Re: Lunch",
      "",
      "Noon works.",
    ].join("\r\n")
    expect(await arrive(ann.username, answer)).toBe(200)
    await expect(page.getByRole("article").getByText("Noon works.")).toBeVisible()
    await page.getByRole("textbox", { name: "Reply" }).fill("See you")
    await settled(page)
    await page.screenshot({ path: info.outputPath("thread.png") })
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze()
      ).violations,
    ).toEqual([])
    await page.getByRole("button", { name: "Reply", exact: true }).click()
    await expect(page.getByRole("article").getByText("See you")).toBeVisible()
    expect(sent[1]).toMatchObject({
      to: ["friend@example.org"],
      subject: "Re: Lunch",
      headers: { "In-Reply-To": "<in-1@example.org>" },
    })

    // The main address has the same thread, with what was written here.
    await openMail(ann.page)
    await list(ann.page).getByRole("link", { name: /Lunch/ }).click()
    for (const text of ["Noon at the corner?", "Noon works.", "See you"]) {
      await expect(ann.page.getByRole("article").getByText(text)).toBeVisible()
    }

    const html =
      '<h1 style="color:#0a5c36">Menu</h1><p>Soup and <b>bread</b>, see <a href="https://example.org/menu">the menu</a>.</p>'
    await main.getByRole("link", { name: "Write" }).click()
    await page.getByLabel("To", { exact: true }).fill("friend@example.org")
    await page.getByLabel("To", { exact: true }).press("Enter")
    await page.getByLabel("Subject").fill("Menu")
    await page.getByRole("button", { name: "Write HTML" }).click()
    await page.getByRole("textbox", { name: "Mail", exact: true }).fill(html)
    await page.getByRole("button", { name: "Preview" }).click()
    const shown = page.frameLocator('iframe[title="Preview of your mail"]')
    await expect(shown.getByRole("heading", { name: "Menu" })).toBeVisible()
    await settled(page)
    await page.screenshot({ path: info.outputPath("html-write.png") })
    await page.getByRole("button", { name: "Send mail" }).click()
    await expect(
      page.frameLocator('iframe[title="Mail from you"]').getByRole("heading", { name: "Menu" }),
    ).toBeVisible()
    expect(sent[2]).toMatchObject({
      html,
      text: expect.stringContaining("Soup and bread"),
    })
    await settled(page)
    await page.screenshot({ path: info.outputPath("html-thread.png") })
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze()
      ).violations,
    ).toEqual([])

    await page.setViewportSize({ width: 390, height: 844 })
    await settled(page)
    await page.screenshot({ path: info.outputPath("html-phone.png") })
    await page.goto(`${MAIL}/mail`)
    await expect(list(page).getByRole("link", { name: /Lunch/ })).toBeVisible()
    await settled(page)
    await page.screenshot({ path: info.outputPath("phone.png") })
    await list(page).getByRole("link", { name: /Lunch/ }).click()
    await expect(page.getByRole("textbox", { name: "Reply" })).toBeVisible()
    await settled(page)
    await page.screenshot({ path: info.outputPath("phone-thread.png") })
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    expect(wide).toBe(false)
  })
  test("mails a code to get back in with, for someone who added an email", async ({
    browser,
  }, info) => {
    const { page, username } = await signUp(browser, "Rae")
    watch(page, problems)
    const dialog = page.getByRole("dialog")
    const mailedCode = () => /\b\d{8}\b/.exec(sent.at(-1)!.text)![0]
    const check = async () =>
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze()
        ).violations,
      ).toEqual([])
    await openAccount(page)
    await page.getByRole("button", { name: "Add email" }).click()
    await dialog.getByLabel("Email").fill("rae@gmail.con")
    await dialog.getByLabel("Your password").fill(PASSWORD)
    const before = sent.length
    await dialog.getByRole("button", { name: "Send code" }).click()
    await expect(dialog.getByText("Did you mean rae@gmail.com?")).toBeVisible()
    expect(sent).toHaveLength(before)
    await settled(page)
    await page.screenshot({ path: info.outputPath("add.png") })
    await check()
    await dialog.getByRole("button", { name: "Yes, use that" }).click()
    await dialog.getByRole("button", { name: "Send code" }).click()
    await expect(dialog.getByText("We sent a code to rae@gmail.com")).toBeVisible()
    await dialog.getByLabel("Code from the email").fill("00000000")
    await dialog.getByRole("button", { name: "Confirm email" }).click()
    await expect(dialog.getByRole("alert")).toContainText("doesn't match")
    await dialog.getByLabel("Code from the email").fill(mailedCode())
    await dialog.getByRole("button", { name: "Confirm email" }).click()
    const on = page.getByText("We can't show you which address it is")
    await expect(on).toBeVisible()
    await on.scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: info.outputPath("on.png") })

    await page.getByRole("button", { name: "Sign out" }).click()
    await dialog.getByRole("button", { name: "Sign out" }).click()
    await page.getByRole("button", { name: "Forgot your password?" }).click()
    await page.getByRole("button", { name: "Use your recovery email" }).click()
    await page.getByLabel("Username").fill(username)
    await page.getByLabel("Recovery email").fill("rae@gmail.com")
    const asked = sent.length
    await page.getByRole("button", { name: "Send code" }).click()
    await expect(page.getByText("a code is on its way")).toBeVisible()
    await expect.poll(() => sent.length).toBe(asked + 1)
    await page.setViewportSize({ width: 390, height: 844 })
    await settled(page)
    await page.screenshot({ path: info.outputPath("back-phone.png") })
    await check()
    await page.getByLabel("Code from the email").fill(mailedCode())
    await page.getByLabel("New password").fill("a brand new password")
    await page.getByRole("button", { name: "Reset password" }).click()
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()

    await page.goto("/privacy")
    await page.getByRole("heading", { name: "We will not give anyone" }).scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: info.outputPath("policy-phone.png") })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByRole("heading", { name: "We will not give anyone" }).scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: info.outputPath("policy.png") })
    await check()
  })
})
