import type { Mail, MailPerson } from "@whispr/sdk"

export interface MailThread {
  id: string
  /** Oldest first. */
  mails: Mail[]
  last: Mail
  subject: string
  unread: number
}

export function threadsOf(all: Iterable<Mail>): MailThread[] {
  const threads = new Map<string, Mail[]>()
  for (const mail of all) threads.set(mail.thread, [...(threads.get(mail.thread) ?? []), mail])
  return [...threads]
    .map(([id, found]) => {
      const mails = found.sort((a, b) => a.at - b.at)
      const unread = mails.filter((mail) => !mail.read).length
      const subject = mails[0]!.subject || "No subject"
      return { id, mails, last: mails.at(-1)!, subject, unread }
    })
    .sort((a, b) => b.last.at - a.last.at)
}

const key = (person: MailPerson) => person.id ?? person.address
/** Everyone once, by name. */
export const mailPeople = (people: MailPerson[]) =>
  [...new Map(people.map((person) => [key(person), person.name || person.address])).values()].join(
    ", ",
  )
/** Who else is in a thread, which is who an answer goes to. */
export const othersIn = ({ last }: MailThread, meId: string) =>
  [last.from, ...last.to].flatMap(({ id }) => (id && id !== meId ? [id] : []))

/** The addresses outside Whispr that an answer goes to. */
export const answerTo = ({ last }: MailThread) =>
  (last.mine ? last.to.map((to) => to.address) : [last.replyTo ?? last.from.address]).filter(
    (address) => address.includes("@"),
  )

/** Answers being written, by thread. They last until the page closes. */
export const replies = new Map<string, string>()

/** Endings nobody can own, and what people meant. */
const ENDINGS: Record<string, string> = {
  ...Object.fromEntries("con cmo ocm comm coom vom xom cpm".split(" ").map((end) => [end, "com"])),
  ...Object.fromEntries("ney nte ent nett".split(" ").map((end) => [end, "net"])),
  ...Object.fromEntries("ogr rog orgg".split(" ").map((end) => [end, "org"])),
}
const COMMON =
  "gmail.com googlemail.com outlook.com hotmail.com yahoo.com icloud.com proton.me protonmail.com".split(
    " ",
  )
/** Real services that look like a mistyped one of those. */
const REAL = new Set(["mail.com", "ymail.com", "email.com"])

/** One letter too many, missing or wrong, or two swapped. */
function oneOff(a: string, b: string) {
  let start = 0
  while (start < a.length && a[start] === b[start]) start++
  let end = 0
  const most = Math.min(a.length, b.length) - start
  while (end < most && a.at(-1 - end) === b.at(-1 - end)) end++
  const [left, right] = [a.slice(start, a.length - end), b.slice(start, b.length - end)]
  return (
    Math.max(left.length, right.length) === 1 ||
    (left.length === 2 && left === [...right].reverse().join(""))
  )
}

/** The address someone probably meant, when this one looks mistyped. */
export function likelyMeant(address: string): string | undefined {
  const at = address.lastIndexOf("@") + 1
  const typed = address.slice(at)
  const fixed = typed.replace(/[^.]+$/, (end) => ENDINGS[end.toLowerCase()] ?? end)
  const domain = fixed.toLowerCase()
  const near =
    COMMON.includes(domain) || REAL.has(domain)
      ? undefined
      : COMMON.find((common) => oneOff(domain, common))
  const meant = near ?? fixed
  return meant === typed ? undefined : address.slice(0, at) + meant
}
