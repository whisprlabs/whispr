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
