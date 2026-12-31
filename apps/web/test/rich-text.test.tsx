import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import { linksIn, richText } from "../src/lib/rich-text.tsx"

const html = (text: string, mentions?: string[]) =>
  renderToStaticMarkup(<>{richText(text, new Set(mentions))}</>).replace(/ class="[^"]*"/g, "")

test("marks nest and stay out of code", () => {
  expect(html("**bold *and italic***")).toBe("<strong>bold <em>and italic</em></strong>")
  expect(html("`**not bold**`")).toBe("<code>**not bold**</code>")
  expect(html("```\na *b*\n```")).toBe("<pre>a *b*</pre>")
  expect(html("~~gone~~ 2 * 3 * 4")).toBe("<s>gone</s> 2 * 3 * 4")
  expect(html("snake_case*glob*s")).toBe("snake_case*glob*s")
})

test("markup and script links are only ever text", () => {
  expect(html("<img src=x onerror=alert(1)>")).toBe("&lt;img src=x onerror=alert(1)&gt;")
  expect(html("javascript:alert(1) data:text/html,x")).toBe("javascript:alert(1) data:text/html,x")
  expect(html('https://a.example/"onmouseover="x')).toContain('href="https://a.example/"')
})

test("links leave sentence punctuation outside", () => {
  expect(html("see https://a.example/b?c=1.")).toMatch(
    /href="https:\/\/a\.example\/b\?c=1"[^>]*>.*<\/a>\.$/,
  )
  expect(linksIn("(https://a.example), https://b.example/x!")).toEqual([
    "https://a.example",
    "https://b.example/x",
  ])
})

test("only members are highlighted as mentions", () => {
  expect(html("@mika hi @nobody and a@mika.example", ["mika"])).toBe(
    "<span>@mika</span> hi @nobody and a@mika.example",
  )
})

test("long unmatched marks finish quickly", () => {
  const started = performance.now()
  for (const text of ["*".repeat(8000), "`".repeat(8000), "~~a ".repeat(2000), "**a ".repeat(2000)])
    void richText(text)
  expect(performance.now() - started).toBeLessThan(1000)
})
