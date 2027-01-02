import type { Mail } from "@whispr/sdk"
import { expect, it } from "vitest"
import { likelyMeant, mailPeople, othersIn, threadsOf } from "../src/lib/mail.ts"
import { linkText } from "../src/lib/rich-text.tsx"

const ann = { id: "a", name: "Ann", address: "ann" }
const me = { id: "m", name: "Me", address: "me" }
const mail = (id: string, thread: string, at: number, more: Partial<Mail> = {}): Mail => ({
  id,
  thread,
  at,
  from: ann,
  to: [me],
  mine: false,
  outside: false,
  subject: id,
  text: "",
  read: true,
  files: [],
  ...more,
})

it("groups mail into threads, newest thread first and oldest mail first", () => {
  const threads = threadsOf([
    mail("reply", "one", 5, { subject: "Re: first", read: false }),
    mail("first", "one", 1),
    mail("other", "two", 3, { subject: "" }),
  ])
  expect(threads.map(({ id, subject, unread }) => [id, subject, unread])).toEqual([
    ["one", "first", 1],
    ["two", "No subject", 0],
  ])
  expect(threads[0]!.mails.map(({ id }) => id)).toEqual(["first", "reply"])
})

it("answers everyone but me, and names people once", () => {
  const ben = { id: "b", name: "Ben", address: "ben" }
  const [thread] = threadsOf([mail("x", "x", 1, { to: [me, ben] })])
  expect(othersIn(thread!, "m")).toEqual(["a", "b"])
  expect(mailPeople([ann, ben, ann])).toBe("Ann, Ben")
})

it("links addresses in a long hostile mail without stalling", () => {
  const nodes = linkText("see https://example.org/a. ok")
  expect(nodes).toHaveLength(4)
  expect(nodes[2]).toBe(".")
  const started = performance.now()
  void linkText("**a ~~b ```".repeat(9000))
  expect(performance.now() - started).toBeLessThan(200)
})

it("spots mistyped addresses, and leaves real ones alone", () => {
  for (const [typed, meant] of [
    ["ann@gmail.con", "ann@gmail.com"],
    ["ann@Shop.CON", "ann@Shop.com"],
    ["ann@gmial.com", "ann@gmail.com"],
    ["ann@gmial.con", "ann@gmail.com"],
    ["ann@gmail.co", "ann@gmail.com"],
    ["ann@hotmal.com", "ann@hotmail.com"],
    ["ann@example.ogr", "ann@example.org"],
  ]) {
    expect(likelyMeant(typed!)).toBe(meant)
  }
  for (const real of [
    "ann@gmail.com",
    "ann@GMAIL.com",
    "ann@mail.com",
    "ann@ymail.com",
    "ann@email.com",
    "ann@example.co",
    "ann@yahoo.co.uk",
    "ann@con.com",
  ]) {
    expect(likelyMeant(real)).toBeUndefined()
  }
})
