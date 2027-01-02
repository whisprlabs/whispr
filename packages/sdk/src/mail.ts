import {
  CryptoError,
  bytesToBase64,
  createMailKey,
  isMailKeyOf,
  openMail,
  sealMail,
  type DeviceIdentity,
  type MailKey,
} from "@whispr/crypto"
import {
  limits,
  mailContent,
  type MailContent,
  type MailDevice,
  type PublicUser,
  type WaitingMail,
} from "@whispr/protocol"
import { ApiError, type Api } from "./api.ts"
import { loadParser, readOutside } from "./outside.ts"
import type { Store } from "./store.ts"
import type { Trust } from "./trust.ts"
import type { ClientEventMap, Mail, MailDraft, MailPerson } from "./types.ts"

export interface OutgoingMail {
  /** Made once for each mail someone writes, so sending it again can't deliver it twice. */
  id: string
  to: PublicUser[]
  subject: string
  text: string
  /** The same as a page. */
  html?: string | undefined
  files: { name: string; mime: string; data: Uint8Array }[]
  /** The thread it answers. */
  thread?: string | undefined
}
/** To people outside Whispr. Everyone who carries it can read it. */
export interface OutgoingEmail extends Omit<OutgoingMail, "to"> {
  to: string[]
}
interface Host {
  api: Api
  store: Store
  trust: Trust
  identity: () => DeviceIdentity & { userId: string }
  me: () => PublicUser
  /** Someone we knew has a new device. */
  keysChanged: (userId: string) => Promise<void>
  emit: <K extends "mail" | "mail-arrived">(type: K, payload: ClientEventMap[K]) => void
  readHtml: (html: string) => string
}
type Mark = Pick<Extract<MailContent, { t: "mark" }>, "ids" | "as">
/** What my other devices still have to hear about: a mark, or an email I sent outside. */
type News = Mark | { sent: string }
type NewFile = { name: string; mime: string; data: Uint8Array; cid?: string | undefined }
type Opened =
  { mail: Omit<Mail, "files">; files: NewFile[] } | { mark: Extract<MailContent, { t: "mark" }> }
const ATTEMPTS = 3
const SENT = { mine: true, read: true, outside: true }
const MARGIN = 1000

const person = ({ id, username, displayName }: PublicUser): MailPerson => ({
  id,
  name: displayName,
  address: username,
})

/** Content as JSON with its length in front, and the files behind it. */
function pack(content: MailContent, files: Uint8Array[] = []): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(content))
  const size = files.reduce((total, file) => total + file.length, 4 + head.length)
  const all = new Uint8Array(size)
  new DataView(all.buffer).setUint32(0, head.length, true)
  all.set(head, 4)
  let at = 4 + head.length
  for (const file of files) {
    all.set(file, at)
    at += file.length
  }
  return all
}
function unpack(data: Uint8Array): { content: MailContent; files: Uint8Array[] } {
  const length = new DataView(data.buffer, data.byteOffset).getUint32(0, true)
  let at = 4 + length
  const content = mailContent.parse(JSON.parse(new TextDecoder().decode(data.subarray(4, at))))
  const sizes = content.t === "mark" ? [] : content.files.map((file) => file.size)
  const files = sizes.map((size) => data.slice(at, (at += size)))
  if (at !== data.length) throw new CryptoError("Mail is not as long as it says")
  return { content, files }
}

/** shortcut: every mail's text and page stay in memory. Load it page by page if someone keeps thousands. */
export class Mailbox {
  readonly all = new Map<string, Mail>()
  readonly #host: Host
  #key: (MailKey & { sent: boolean }) | undefined
  #queue: Promise<unknown> = Promise.resolve()
  #marking: Promise<unknown> = Promise.resolve()

  constructor(host: Host) {
    this.#host = host
  }

  async load() {
    this.#reset()
    const { store } = this.#host
    this.#key = await store.get("mail-key")
    for (const key of await store.keys("mail:")) {
      const mail = await store.get<Mail>(key)
      if (mail) this.all.set(mail.id, mail)
    }
  }
  /** The store was emptied. */
  forget() {
    this.#reset()
    this.#host.emit("mail", undefined)
  }
  #reset() {
    this.all.clear()
    this.#key = undefined
  }

  /** One at a time, so a mail that arrives during a run is found by the next one. */
  sync(): Promise<void> {
    const run = this.#queue.then(() => this.#sync())
    this.#queue = run.catch(() => undefined)
    return run
  }

  async #sync() {
    const { api, store, identity } = this.#host
    if (!this.#key?.sent) {
      // Saved first: a key the server hands out must never exist only in memory.
      this.#key ??= { ...(await createMailKey(identity())), sent: false }
      await store.write({ set: { "mail-key": this.#key } })
      await api.putMailKey({ key: this.#key.publicKey, signature: this.#key.signature })
      this.#key = { ...this.#key, sent: true }
      await store.write({ set: { "mail-key": this.#key } })
    }
    await this.#tellOthers()
    for (;;) {
      const waiting = await api.mail()
      let failure: unknown
      for (const item of waiting) {
        try {
          if (!this.all.has(item.id)) await this.#take(item)
          // Only after it is saved here, because this is when the server may delete it.
          await api.deleteMail(item.id)
        } catch (error) {
          // One that can't be fetched must not hold up the rest. It is tried again next time.
          failure ??= error
        }
      }
      if (failure) throw failure as Error
      if (waiting.length === 0) return
    }
  }

  /** Changes my other devices haven't heard of yet, perhaps because I was offline. */
  async #tellOthers() {
    const { store } = this.#host
    for (;;) {
      const [next] = (await store.get<News[]>("mail-marks")) ?? []
      if (!next) return
      if ("sent" in next) await this.#copy(next.sent)
      else {
        const content: MailContent = { t: "mark", from: this.#from(), ...next }
        await this.#deliver(crypto.randomUUID(), [], pack(content))
      }
      await this.#changeMarks((marks) => marks.slice(1))
    }
  }
  /** One at a time, because a mark can be added while another one is being sent. */
  #changeMarks(change: (marks: News[]) => News[]) {
    const { store } = this.#host
    const run = this.#marking.then(async () => {
      const marks = change((await store.get<News[]>("mail-marks")) ?? [])
      await store.write({ set: { "mail-marks": marks } })
    })
    this.#marking = run.catch(() => undefined)
    return run
  }

  async #take(item: WaitingMail) {
    const { api, trust, keysChanged, me } = this.#host
    let data: Uint8Array
    try {
      data = await api.mailBody(item.id)
    } catch (error) {
      // Picked up by an earlier run whose answer got lost.
      if (error instanceof ApiError && error.status === 404) return
      throw error
    }
    const { from } = item
    if (from?.user) {
      const sender = { id: from.deviceId, userId: from.user.id, signatureKey: from.signatureKey }
      for (const userId of await trust.observe([sender])) {
        if (userId !== me().id) await keysChanged(userId)
      }
    }
    // Loaded first, because failing to load it says nothing about the mail.
    if (!from) await loadParser()
    let opened: Opened
    try {
      opened = await this.#open(item, data)
    } catch {
      opened = { mail: this.#unreadable(item), files: [] }
    }
    // Not caught: the server keeps a mail until it is safely stored here.
    if ("mark" in opened) await this.#mark(opened.mark)
    // An email of mine has its own id, so it's only now clear that it is here already.
    else if (!this.all.has(opened.mail.id))
      await this.#save(opened.mail, opened.files, !opened.mail.mine)
  }

  async #open(item: WaitingMail, data: Uint8Array): Promise<Opened> {
    const { trust, identity, readHtml, me } = this.#host
    const { from } = item
    const base = { id: item.id, at: Date.parse(item.at) }
    const signer = from && trust.key(from.deviceId)
    if (signer === undefined) throw new CryptoError("Unknown sender")
    const { deviceId } = identity()
    const key = this.#key!.privateKey
    const packed = await openMail(deviceId, key, item.id, item.sealedKey, data, signer)

    if (!from) {
      const { answers, files, ...rest } = await readOutside(packed, readHtml)
      const earlier = this.#answered(answers, rest)
      const mail = {
        ...base,
        ...rest,
        to: [person(me())],
        mine: false,
        read: false,
        outside: true,
        thread: earlier?.thread ?? item.id,
      }
      return { mail, files }
    }

    const { content, files } = unpack(packed)
    const userId = trust.owner(from.deviceId)
    if (content.from.deviceId !== from.deviceId || content.from.userId !== userId) {
      throw new CryptoError("Mail names a different sender")
    }
    const mine = userId === me().id
    if (content.t === "mark") {
      if (!mine) throw new CryptoError("Only my own devices can mark my mail")
      return { mark: content }
    }
    if (content.t === "email") {
      if (!mine) throw new CryptoError("Only my own devices can say what I sent")
      const { id, at, thread, messageId, subject, text, html } = content
      const to = content.to.map((address) => ({ name: "", address }))
      const from = person(me())
      const mail = { ...SENT, id, at, thread, messageId, subject, text, html, from, to }
      return { mail, files: content.files.map((file, i) => ({ ...file, data: files[i]! })) }
    }
    // Without this, someone could pass a mail on and it would look like it was sent to me.
    if (!mine && !content.to.some((to) => to.id === me().id)) {
      throw new CryptoError("Mail was meant for someone else")
    }
    const { subject, text, html, thread } = content
    const mail = {
      ...base,
      subject,
      text,
      html,
      mine,
      read: mine,
      outside: false,
      thread: this.#inThread(thread, userId) ? thread : item.id,
      from: from.user ? person(from.user) : { name: "Deleted account", address: "" },
      to: content.to.map(({ id, username, displayName }) => ({
        id,
        name: displayName,
        address: username,
      })),
    }
    return { mail, files: content.files.map((file, index) => ({ ...file, data: files[index]! })) }
  }

  /** The email from outside, or to there, that this one answers. */
  #answered(ids: string[], { from, subject }: Pick<Mail, "from" | "subject">) {
    const outside = [...this.all.values()].filter((mail) => mail.outside)
    const bare = (text: string) => text.replace(/^((re|aw|sv|antw)\s*:\s*)+/i, "").trim()
    return (
      outside.find((mail) => mail.messageId && ids.includes(mail.messageId)) ??
      // Services may replace the id of what I sent. Then it's the last mail to them called that.
      (bare(subject) !== subject.trim()
        ? outside
            .toSorted((a, b) => b.at - a.at)
            .find(
              (mail) =>
                mail.mine &&
                bare(mail.subject) === bare(subject) &&
                mail.to.some((to) => to.address.toLowerCase() === from.address.toLowerCase()),
            )
        : undefined)
    )
  }

  #unreadable = ({ id, at, from }: WaitingMail): Omit<Mail, "files"> => ({
    id,
    at: Date.parse(at),
    mine: false,
    read: false,
    outside: !from,
    thread: id,
    from: from?.user ? person(from.user) : { name: "Unknown sender", address: "" },
    to: [person(this.#host.me())],
    subject: "Mail that couldn't be opened",
    text: "This mail couldn't be opened. It may have been damaged or changed on the way, so Whispr won't show what was in it.",
  })

  /** People can only add to threads they are part of. One we haven't seen may still arrive. */
  #inThread(thread: string, userId: string) {
    const known = [...this.all.values()].filter((mail) => mail.thread === thread)
    return (
      known.length === 0 ||
      known.some((mail) => [mail.from, ...mail.to].some((someone) => someone.id === userId))
    )
  }

  async #save(mail: Omit<Mail, "files">, files: NewFile[], arrived: boolean) {
    // Signed out in the meantime. The next person to sign in here must not find it.
    if (!this.#key) throw new Error("You're signed out")
    const set: Record<string, unknown> = {}
    const listed = files.map(({ name, mime, data, cid }) => {
      const id = crypto.randomUUID()
      set[`file:${id}`] = data
      return { id, name, mime, size: data.length, cid }
    })
    const saved: Mail = { ...mail, files: listed }
    await this.#host.store.write({ set: { ...set, [`mail:${mail.id}`]: saved } })
    this.all.set(mail.id, saved)
    this.#host.emit("mail", undefined)
    if (arrived) this.#host.emit("mail-arrived", saved)
  }

  // ---- sending ----

  /** Everyone's current names, which is who a mail will really go to. */
  people = async (ids: string[]) => (await this.#host.api.mailRoster(ids)).users

  async send({ id, to, subject, text, html, files, thread }: OutgoingMail) {
    const { me } = this.#host
    const people = to.filter((someone) => someone.id !== me().id)
    if (people.length === 0) throw new Error("Use Saved messages to write to yourself")
    const content: MailContent = {
      t: "mail",
      from: this.#from(),
      to: people.map(({ id, username, displayName }) => ({ id, username, displayName })),
      thread: thread ?? id,
      subject,
      text,
      html,
      files: files.map(({ name, mime, data }) => ({ name, mime, size: data.length })),
    }
    const packed = pack(
      content,
      files.map((file) => file.data),
    )
    if (packed.length > limits.mailBytes - MARGIN) {
      throw new Error("A mail and its files can be 25 MB together")
    }
    const at = await this.#deliver(
      id,
      people.map((someone) => someone.id),
      packed,
    )
    await this.#save(
      {
        id,
        at,
        thread: content.thread,
        from: person(me()),
        to: people.map(person),
        mine: true,
        read: true,
        outside: false,
        subject,
        text,
        html,
      },
      files,
      false,
    )
  }

  /** Sends a normal email. Only its copies on my devices are encrypted. */
  async sendEmail({ id, to, subject, text, html, files, thread }: OutgoingEmail) {
    if (files.reduce((sum, file) => sum + file.data.length, 0) > limits.emailBytes) {
      throw new Error("The files in an email can be 18 MB together")
    }
    const answers = [...this.all.values()]
      .filter((mail) => thread && mail.thread === thread)
      .sort((a, b) => a.at - b.at)
      .flatMap((mail) => mail.messageId ?? [])
      .slice(-50)
    const { messageId } = await this.#host.api.sendEmail({
      id,
      to,
      subject,
      text,
      html,
      files: files.map(({ name, mime, data }) => ({ name, mime, data: bytesToBase64(data) })),
      answers,
    })
    await this.#save(
      {
        ...SENT,
        id,
        at: Date.now(),
        thread: thread ?? id,
        messageId,
        from: person(this.#host.me()),
        to: to.map((address) => ({ name: "", address })),
        subject,
        text,
        html,
      },
      files,
      false,
    )
    // It's out. My other devices not hearing of it yet must not look like it failed.
    await this.#changeMarks((marks) => [...marks, { sent: id }])
    void this.sync().catch(() => undefined)
  }

  async #copy(id: string) {
    const mail = this.all.get(id)
    // Deleted before the others heard of it, which they then don't have to.
    if (!mail?.messageId) return
    const { at, thread, messageId, subject, text, html } = mail
    const content: MailContent = {
      t: "email",
      from: this.#from(),
      id,
      at,
      to: mail.to.map((to) => to.address),
      thread,
      messageId,
      subject,
      text,
      html,
      files: mail.files.map(({ name, mime, size }) => ({ name, mime, size })),
    }
    const data = await Promise.all(mail.files.map((file) => this.openFile(file.id)))
    await this.#deliver(crypto.randomUUID(), [], pack(content, data))
  }

  #from = () => {
    const { userId, deviceId } = this.#host.identity()
    return { userId, deviceId }
  }

  async #deliver(id: string, to: string[], content: Uint8Array): Promise<number> {
    const { api, trust, identity, me, keysChanged } = this.#host
    for (let attempt = 1; ; attempt++) {
      const { devices } = await api.mailRoster(to.length > 0 ? to : [me().id])
      for (const userId of await trust.observe(devices)) {
        if (userId !== me().id) await keysChanged(userId)
      }
      const others = devices.filter((device) => device.id !== identity().deviceId)
      for (const device of others) await this.#requireGenuine(device)
      if (others.length === 0) {
        if (to.length === 0) return Date.now()
        throw new Error("They can't get mail yet. They have to open the newest Whispr once first.")
      }
      const { data, keys } = await sealMail(identity(), id, content, others)
      try {
        return Date.parse((await api.sendMail({ id, to, keys }, data)).at)
      } catch (error) {
        const changed = error instanceof ApiError && error.code === "roster_changed"
        if (!changed || attempt === ATTEMPTS) throw error
      }
    }
  }

  async #requireGenuine(device: MailDevice) {
    const { id, signatureKey, mailKey, mailKeySignature } = device
    const genuine =
      this.#host.trust.matches(device) &&
      (await isMailKeyOf(id, signatureKey, mailKey, mailKeySignature))
    if (!genuine) throw new Error("A device's key doesn't check out, so nothing was sent")
  }

  // ---- reading and deleting ----

  async #mark({ ids, as }: Mark) {
    const known = ids.flatMap((id) => this.all.get(id) ?? [])
    if (as === "deleted") {
      for (const mail of known) this.all.delete(mail.id)
      await this.#host.store.write({
        delete: known.flatMap((mail) => [
          `mail:${mail.id}`,
          ...mail.files.map((file) => `file:${file.id}`),
        ]),
      })
    } else {
      const set: Record<string, Mail> = {}
      for (const mail of known) {
        const changed = { ...mail, read: as === "read" }
        set[`mail:${mail.id}`] = changed
        this.all.set(mail.id, changed)
      }
      await this.#host.store.write({ set })
    }
    this.#host.emit("mail", undefined)
  }

  /** Changes it here at once, and on my other devices as soon as they can be told. */
  async mark(ids: string[], as: Mark["as"]) {
    await this.#mark({ ids, as })
    const added: Mark[] = []
    for (let at = 0; at < ids.length; at += limits.mailMarks) {
      added.push({ ids: ids.slice(at, at + limits.mailMarks), as })
    }
    await this.#changeMarks((marks) => [...marks, ...added])
    // Every sync sends what is left, so this one failing loses nothing.
    void this.sync().catch(() => undefined)
  }

  async openFile(id: string): Promise<Uint8Array> {
    const data = await this.#host.store.get<Uint8Array>(`file:${id}`)
    if (!data) throw new Error("That file isn't on this device")
    return data
  }

  // ---- drafts and history ----

  draft = () => this.#host.store.get<MailDraft>("mail-draft")
  saveDraft = (draft: MailDraft | null) =>
    this.#host.store.write(draft ? { set: { "mail-draft": draft } } : { delete: ["mail-draft"] })

  /** Adds mail from a backup or another device. Nothing already here is overwritten. */
  async merge(mails: Mail[]): Promise<number> {
    const missing = mails.filter((mail) => !this.all.has(mail.id))
    await this.#host.store.write({
      set: Object.fromEntries(missing.map((mail) => [`mail:${mail.id}`, mail])),
    })
    for (const mail of missing) this.all.set(mail.id, mail)
    if (missing.length > 0) this.#host.emit("mail", undefined)
    return missing.length
  }
}
