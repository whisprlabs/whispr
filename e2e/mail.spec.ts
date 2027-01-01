import { expect, test, type Page } from "@playwright/test"
import { signUp, watch, type Person } from "./helpers.ts"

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

test("two people write, answer and delete mail", async ({ browser }) => {
  const [ann, ben] = await Promise.all([signUp(browser, "Ann"), signUp(browser, "Ben")])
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
  const ann = await signUp(browser, "Ann")
  watch(ann.page, problems)
  const { page } = ann
  await compose(ann, "someone@example.org", "Half written", "Not done")
  await expect(page.getByText("can't send to normal email addresses")).toBeVisible()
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

test("normal email arrives as text, with nothing loaded or run", async ({ browser }) => {
  const ann = await signUp(browser, "Ann")
  const { page, username } = ann
  watch(page, problems)
  const asked: string[] = []
  page.on("request", (request) => asked.push(request.url()))
  expect(await arrive(username, "Subject: Early\r\n\r\nhi")).toBe(404)

  await openMail(page)
  await page.getByRole("link", { name: "Get normal email here too" }).click()
  await page.getByRole("switch", { name: "Receive normal email" }).click()
  await expect(page.getByText(`${username}@mail.localhost`, { exact: true })).toBeVisible()

  const html = `<head><style>p{color:red}</style><title>t</title></head><body>
    <div style="display:none">hidden preview</div><h1>Your order</h1><p>It   is on
    its way.<br>Thanks</p><ul><li>Lamp</li></ul><script>document.title="run"</script>
    <img src="http://tracker.example/open.gif" onerror="document.title='run'" alt="Our logo">
    <a href="http://evil.example/x">https://bank.example</a><a href="javascript:alert(1)">Press</a>`
  const raw = `From: "Shop" <orders@shop.example>\r\nSubject: Order 12\r\nContent-Type: text/html\r\n\r\n${html}`
  expect(await arrive(`${username}+shop`, raw)).toBe(200)
  await openMail(page)
  await list(page)
    .getByRole("link", { name: /Shop.*Order 12/ })
    .click()
  const article = page.getByRole("article")
  await expect(article).toContainText("Your order")
  const text = await article.innerText()
  expect(text).toContain("It is on its way.\nThanks\n\n- Lamp")
  expect(text).toContain("https://bank.example (http://evil.example/x)")
  expect(text).toContain("Our logo")
  for (const word of ["hidden preview", "color", "document", "javascript"]) {
    expect(text).not.toContain(word)
  }
  await expect(page.getByText("Normal email, not end-to-end encrypted")).toBeVisible()
  await expect(page.getByText("You can't answer normal email")).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Reply" })).toHaveCount(0)
  expect(asked.filter((url) => /tracker|evil|bank/.test(url))).toEqual([])
  await expect(page).not.toHaveTitle("run")

  await page.getByRole("link", { name: "Settings" }).click()
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Mail" })
    .click()
  await page.getByRole("switch", { name: "Receive normal email" }).click()
  await expect(page.getByText("You'd get")).toBeVisible()
  expect(await arrive(username, "Subject: Late\r\n\r\nhi")).toBe(404)
})
