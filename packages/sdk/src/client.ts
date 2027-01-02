import {
  CryptoError,
  Mls,
  bytesToBase64,
  createIdentity,
  createKeyPackage,
  decodeState,
  decryptFile,
  encodeState,
  encryptFile,
  epochOf,
  groupDevices,
  openBackup,
  safetyNumber,
  sealBackup,
  type DeviceIdentity,
  type GroupState,
  type StoredKeyPackage,
} from "@whispr/crypto"
import {
  HISTORY_FILES,
  content as contentSchema,
  limits,
  type Attachment,
  type Content,
  type ConversationDetail,
  type CreateConversationBody,
  type Me,
  type NewDevice,
  type UsedPasskey,
  type ServerEvent,
  type WelcomeEnvelope,
  type WireMessage,
} from "@whispr/protocol"
import {
  Api,
  ApiError,
  NetworkError,
  type Progress,
  type RecoverByEmail,
  type Transport,
} from "./api.ts"
import { applyContent, notice, type ChatContent } from "./content.ts"
import { Mailbox } from "./mail.ts"
import { LiveSocket } from "./socket.ts"
import type { Store, StoreWrite } from "./store.ts"
import { Trust } from "./trust.ts"
import type {
  ClientEventMap,
  Conversation,
  ConversationSettings,
  LocalMessage,
  Mail,
  Notice,
} from "./types.ts"

const KEY_PACKAGES = 30
const DAY = 86_400_000
/** Sorts after every real sequence number until the server assigns one. */
const PENDING_ORDER = 1e15
const RETRY_MS = 2000
const COMMIT_ATTEMPTS = 6

interface Group {
  generation: number
  state: GroupState
  /** Last sequence applied to `state`. */
  cursor: number
  pending: { clientId: string; next: GroupState } | null
}
interface StoredGroup {
  generation: number
  state: Uint8Array
  cursor: number
  pending: { clientId: string; next: Uint8Array } | null
}
interface OutboxEntry {
  clientId: string
  conversationId: string
  content: Content
  queuedAt: number
}
type SavedKeyPackage = StoredKeyPackage & { createdAt: number; lastResort: boolean }
interface Identity extends DeviceIdentity {
  userId: string
}
interface Backup {
  messages: LocalMessage[]
  settings: Record<string, ConversationSettings>
  /** Missing from backups made before there was mail. */
  mail?: Mail[]
}
type History = Extract<Content, { t: "history" }>
/** At worst three bytes each, which still fits in one upload. */
const HISTORY_CHARS = 8_000_000

const defaultSettings: ConversationSettings = {
  name: "",
  description: "",
  expiresIn: null,
  pinned: false,
  archived: false,
  muted: false,
  draft: "",
}
const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class WhisprClient {
  readonly api: Api
  readonly conversations = new Map<string, Conversation>()
  readonly mail: Mailbox
  me: Me | null = null

  readonly #store: Store
  readonly #trust: Trust
  readonly #socket: LiveSocket
  readonly #groups = new Map<string, Group>()
  readonly #locks = new Map<string, Promise<unknown>>()
  readonly #listeners = new Map<keyof ClientEventMap, Set<(payload: never) => void>>()
  readonly #expiring = new Map<string, { conversationId: string; at: number }>()
  #identity: Identity | null = null
  #expiryTimer: ReturnType<typeof setInterval> | undefined
  #syncing: Promise<void> | null = null
  #retryTimer: ReturnType<typeof setTimeout> | undefined
  #retryDelay = RETRY_MS
  #running = false
  #noticeCount = 0

  constructor(transport: Transport, store: Store, readHtml = (html: string) => html) {
    this.api = new Api(transport)
    this.#store = store
    this.#trust = new Trust(store)
    this.#socket = new LiveSocket(this.api, {
      onEvent: (event) => void this.#onEvent(event).catch((error) => this.#problem(error)),
      onState: (state) => this.#emit("connection", state),
      onRejected: () => void this.#checkSession(),
    })
    this.mail = new Mailbox({
      api: this.api,
      store,
      trust: this.#trust,
      identity: () => this.#identity!,
      me: () => this.me!,
      keysChanged: (userId) => this.#keysChanged(userId),
      emit: (type, payload) => this.#emit(type, payload),
      readHtml,
    })
  }

  // ---- events ----

  on<K extends keyof ClientEventMap>(type: K, listener: (payload: ClientEventMap[K]) => void) {
    const set = this.#listeners.get(type) ?? new Set()
    this.#listeners.set(type, set)
    set.add(listener)
    return () => void set.delete(listener)
  }
  #emit<K extends keyof ClientEventMap>(type: K, payload: ClientEventMap[K]) {
    for (const listener of this.#listeners.get(type) ?? []) listener(payload as never)
  }
  #problem(error: unknown) {
    if (error instanceof NetworkError) return
    this.#emit("problem", error instanceof Error ? error.message : "Something went wrong")
  }

  // ---- account ----

  /** Creates this device's keys. Private halves go to the local store and nowhere else. */
  async #newDevice(name: string) {
    const identity = await createIdentity(crypto.randomUUID())
    const packages = await this.#makeKeyPackages(identity)
    const device: NewDevice = {
      id: identity.deviceId,
      name,
      signatureKey: bytesToBase64(identity.publicKey),
      ...packages.upload,
    }
    return { identity, device, packages: packages.save }
  }

  async #makeKeyPackages(identity: DeviceIdentity) {
    const made = await Promise.all(
      Array.from({ length: KEY_PACKAGES + 1 }, () => createKeyPackage(identity)),
    )
    const save: Record<string, SavedKeyPackage> = {}
    made.forEach((keyPackage, index) => {
      save[`kp:${keyPackage.ref}`] = {
        ...keyPackage,
        createdAt: Date.now(),
        lastResort: index === KEY_PACKAGES,
      }
    })
    const publics = made.map((keyPackage) => keyPackage.publicPackage)
    return {
      save,
      upload: { keyPackages: publics.slice(0, -1), lastResort: publics[KEY_PACKAGES]! },
    }
  }

  async #enter(
    deviceName: string,
    submit: (device: NewDevice) => Promise<{ me: Me; recoveryCodes?: string[] }>,
  ) {
    const { identity, device, packages } = await this.#newDevice(deviceName)
    const result = await submit(device)
    await this.#store.clear()
    this.#identity = { ...identity, userId: result.me.id }
    this.me = result.me
    await this.#store.write({ set: { identity: this.#identity, me: result.me, ...packages } })
    await this.#trust.load()
    await this.mail.load()
    await this.#trust.trustOwn(identity.deviceId, result.me.id, device.signatureKey)
    return result
  }

  register = (form: { username: string; displayName: string; password: string }, device: string) =>
    this.#enter(device, (keys) => this.api.register({ ...form, device: keys }))
  login = (form: { username: string; password: string; code?: string }, device: string) =>
    this.#enter(device, (keys) => this.api.login({ ...form, device: keys }))
  passkeyLogin = (passkey: UsedPasskey, device: string) =>
    this.#enter(device, (keys) => this.api.passkeyLogin({ passkey, device: keys }))
  recover = (form: { username: string; code: string; newPassword: string }, device: string) =>
    this.#enter(device, (keys) => this.api.recover({ ...form, device: keys }))

  recoverByEmail = (form: RecoverByEmail, device: string) =>
    this.#enter(device, (keys) => this.api.recoverByEmail({ ...form, device: keys }))

  /** This device's own public key, read from local storage and never from the server. */
  get deviceKey(): string {
    return bytesToBase64(this.#identity!.publicKey)
  }

  /** Loads the last session from this device. Works offline. */
  async restore(): Promise<boolean> {
    this.#identity = (await this.#store.get<Identity>("identity")) ?? null
    this.me = (await this.#store.get<Me>("me")) ?? null
    if (!this.#identity || !this.me) return false
    await this.#trust.load()
    await this.mail.load()
    for (const key of await this.#store.keys("group:")) {
      const saved = await this.#store.get<StoredGroup>(key)
      if (!saved) continue
      this.#groups.set(key.slice("group:".length), {
        generation: saved.generation,
        cursor: saved.cursor,
        state: decodeState(saved.state),
        pending: saved.pending && {
          clientId: saved.pending.clientId,
          next: decodeState(saved.pending.next),
        },
      })
    }
    for (const key of await this.#store.keys("detail:")) {
      const detail = await this.#store.get<ConversationDetail>(key)
      if (detail) await this.#adopt(detail, false)
    }
    const expiring =
      await this.#store.get<[string, { conversationId: string; at: number }][]>("expiring")
    for (const [id, entry] of expiring ?? []) this.#expiring.set(id, entry)
    return true
  }

  start() {
    this.#running = true
    this.#socket.start()
    clearInterval(this.#expiryTimer)
    this.#expiryTimer = setInterval(() => void this.#expire(), 1000)
  }
  stop() {
    this.#running = false
    this.#socket.stop()
    clearTimeout(this.#retryTimer)
    this.#retryTimer = undefined
    clearInterval(this.#expiryTimer)
  }
  reconnect() {
    this.#socket.retryNow()
    if (this.#retryTimer) void this.#flushOutbox()
  }

  async logout() {
    this.stop()
    try {
      await this.api.logout()
    } finally {
      await this.#wipe()
    }
  }
  async setMailAddress(on: boolean) {
    await this.#patchMe({ mail: await this.api.setMailAddress(on) })
  }
  async turnOnTwoStep(form: { password: string; secret: string; code: string }) {
    await this.api.turnOnTwoStep(form)
    await this.#patchMe({ twoStep: true })
  }
  async turnOffTwoStep(password: string) {
    await this.api.turnOffTwoStep(password)
    await this.#patchMe({ twoStep: false })
  }
  async confirmRecoveryEmail(emailCode: string) {
    await this.api.confirmRecoveryEmail(emailCode)
    await this.#patchMe({ recoveryEmail: true })
  }
  async removeRecoveryEmail(password: string) {
    await this.api.removeRecoveryEmail(password)
    await this.#patchMe({ recoveryEmail: false })
  }
  async #patchMe(change: Partial<Me>) {
    await this.#store.write({ set: { me: (this.me = { ...this.me!, ...change }) } })
    this.#emit("account", undefined)
  }
  async deleteAccount(password: string) {
    await this.api.deleteAccount(password)
    this.stop()
    await this.#wipe()
  }
  async #wipe() {
    await this.#store.clear()
    this.#groups.clear()
    this.#expiring.clear()
    this.conversations.clear()
    this.#identity = null
    this.me = null
    this.mail.forget()
    this.#emit("signed-out", undefined)
  }
  async #checkSession() {
    try {
      await this.#refreshMe()
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.code === "account_suspended")
      ) {
        this.stop()
        await this.#wipe()
      }
    }
  }
  async #refreshMe() {
    this.me = await this.api.me()
    await this.#store.write({ set: { me: this.me } })
    this.#emit("account", undefined)
  }
  updateMe(change: Parameters<Api["updateMe"]>[0]) {
    // In turn, so an older answer never replaces a newer one.
    return this.#lock("me", async () => {
      this.me = await this.api.updateMe(change)
      await this.#store.write({ set: { me: this.me } })
      this.#emit("account", undefined)
    })
  }

  // ---- sync ----

  /** Catches up on everything missed. Safe to call at any time; overlapping calls share one run. */
  sync(): Promise<void> {
    this.#syncing ??= this.#sync().finally(() => (this.#syncing = null))
    return this.#syncing
  }

  async #sync() {
    await this.#refreshMe()
    if (!this.me?.deviceApproved) return
    const details = await this.api.conversations()
    const present = new Set(details.map((detail) => detail.id))
    for (const id of this.conversations.keys()) if (!present.has(id)) await this.#markLeft(id)
    for (const detail of details) await this.#adopt(detail)
    this.#emit("conversations", undefined)
    await this.#welcomes()
    await Promise.all(
      details.map(({ id }) =>
        this.#lock(id, () => this.#reconcile(id)).catch((error) => this.#problem(error)),
      ),
    )
    await this.#flushOutbox()
    await this.#refillKeyPackages()
    await this.mail.sync().catch((error: unknown) => this.#problem(error))
    void this.#takeHistory()
  }

  /** One conversation at a time: MLS state must never be advanced by two tasks at once. */
  #lock<T>(id: string, task: () => Promise<T>): Promise<T> {
    const run = (this.#locks.get(id) ?? Promise.resolve()).then(task, task)
    this.#locks.set(
      id,
      run.catch(() => undefined),
    )
    return run
  }

  async #onEvent(event: ServerEvent) {
    switch (event.t) {
      case "ready":
        return this.sync()
      case "message":
        return this.#lock(event.conversationId, () => this.#onMessage(event))
      case "conversation":
        return this.#onConversation(event.conversationId)
      case "welcome":
        return this.#welcomes()
      case "mail":
        return this.mail.sync()
      case "receipt":
        return this.#onReceipt(event)
      case "typing":
      case "presence":
        return this.#emit(event.t, event as never)
      case "contacts":
      case "official":
        return this.#emit(event.t, undefined)
      case "account": {
        const before = this.me?.deviceApproved
        await this.#refreshMe()
        if (!before && this.me?.deviceApproved) await this.sync()
      }
    }
  }

  async #onMessage({ conversationId, message }: Extract<ServerEvent, { t: "message" }>) {
    const group = this.#groups.get(conversationId)
    if (!group) return
    if (message.seq === group.cursor + 1) await this.#applyWire(conversationId, message)
    else if (message.seq > group.cursor) await this.#pull(conversationId)
    this.#acknowledge(conversationId)
  }

  #acknowledge(conversationId: string) {
    const group = this.#groups.get(conversationId)
    if (group) this.#socket.send({ t: "ack", conversationId, seq: group.cursor })
  }

  async #onConversation(id: string) {
    const detail = await this.#fetchDetail(id)
    if (!detail) return
    // Everyone online sees the same change. Spreading out means one commit instead of many.
    const mine = detail.devices.some((d) => d.userId === this.me?.id && !d.live)
    await wait(mine ? 0 : 200 + Math.random() * 800)
    // Another client may own this device's keys by now, so a stopped one must not touch them.
    if (!this.#running) return
    await this.#lock(id, () => this.#reconcile(id))
  }

  async #onReceipt(event: Extract<ServerEvent, { t: "receipt" }>) {
    const conversation = this.conversations.get(event.conversationId)
    if (!conversation) return
    const { deliveredSeq = 0, readSeq = 0 } = event
    const members = conversation.detail.members.map((member) =>
      member.user.id === event.userId
        ? {
            ...member,
            deliveredSeq: Math.max(member.deliveredSeq, deliveredSeq),
            readSeq: Math.max(member.readSeq, readSeq),
          }
        : member,
    )
    await this.#update(event.conversationId, { detail: { ...conversation.detail, members } })
    if (event.userId === this.me?.id && readSeq) await this.#recount(event.conversationId)
  }

  async #fetchDetail(id: string): Promise<ConversationDetail | null> {
    try {
      const detail = await this.api.conversation(id)
      await this.#adopt(detail)
      this.#emit("conversations", undefined)
      return detail
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error
      await this.#markLeft(id)
      return null
    }
  }

  /** Merges what the server says about a conversation into what this device knows. */
  async #adopt(detail: ConversationDetail, fresh = true) {
    const existing = this.conversations.get(detail.id)
    const group = this.#groups.get(detail.id)
    const settings =
      existing?.settings ??
      (await this.#store.get<ConversationSettings>(`settings:${detail.id}`)) ??
      defaultSettings
    const last = existing
      ? existing.last
      : ((await this.#store.messages(detail.id, Infinity, 1))[0] ?? null)
    this.conversations.set(detail.id, {
      id: detail.id,
      detail,
      settings,
      last,
      unread: existing?.unread ?? 0,
      ready: group?.generation === detail.generation,
      left: !fresh && (await this.#store.get<boolean>(`left:${detail.id}`)) === true,
    })
    if (fresh) {
      const gained = await this.#trust.observe(detail.devices)
      for (const userId of gained) if (userId !== this.me?.id) await this.#keysChanged(userId)
      await this.#store.write({
        set: { [`detail:${detail.id}`]: detail },
        delete: [`left:${detail.id}`],
      })
    }
    await this.#recount(detail.id)
  }

  async #keysChanged(userId: string) {
    for (const [id, { detail }] of this.conversations) {
      if (detail.members.some((member) => member.user.id === userId)) {
        await this.#note(id, { type: "keys-changed", userId })
      }
    }
  }

  async #markLeft(id: string) {
    this.#groups.delete(id)
    await this.#store.write({ set: { [`left:${id}`]: true }, delete: [`group:${id}`] })
    await this.#update(id, { left: true, ready: false })
  }

  async #update(id: string, change: Partial<Conversation>) {
    const conversation = this.conversations.get(id)
    if (!conversation) return
    this.conversations.set(id, { ...conversation, ...change })
    const set: Record<string, unknown> = {}
    if (change.detail) set[`detail:${id}`] = change.detail
    if (change.settings) set[`settings:${id}`] = change.settings
    if (Object.keys(set).length > 0) await this.#store.write({ set })
    this.#emit("conversations", undefined)
  }

  async #recount(id: string) {
    const conversation = this.conversations.get(id)
    if (!conversation) return
    const readSeq = conversation.detail.members.find((m) => m.user.id === this.me?.id)?.readSeq ?? 0
    const recent = await this.#store.messages(id, Infinity, 100)
    const unread = recent.filter(
      (m) => m.kind !== "notice" && m.senderId !== this.me?.id && (m.seq ?? 0) > readSeq,
    ).length
    const last = recent.find((m) => m.kind !== "notice") ?? recent[0] ?? null
    this.conversations.set(id, { ...this.conversations.get(id)!, unread, last })
  }

  // ---- group keys ----

  #mls(conversationId: string): Mls {
    return new Mls(async (deviceId) => {
      const known = this.#trust.key(deviceId)
      if (known) return known
      // A device we have not met yet. Ask who it belongs to, then pin the answer.
      await this.#fetchDetail(conversationId)
      return this.#trust.key(deviceId)
    })
  }

  #storedGroup(id: string, group: Group): StoreWrite["set"] {
    const stored: StoredGroup = {
      generation: group.generation,
      cursor: group.cursor,
      state: encodeState(group.state),
      pending: group.pending && {
        clientId: group.pending.clientId,
        next: encodeState(group.pending.next),
      },
    }
    return { [`group:${id}`]: stored }
  }
  async #saveGroup(id: string, group: Group, also: StoreWrite = {}) {
    await this.#store.write({ ...also, set: { ...also.set, ...this.#storedGroup(id, group) } })
    this.#groups.set(id, group)
  }

  async #welcomes() {
    for (const envelope of await this.api.welcomes()) {
      await this.#lock(envelope.conversationId, () => this.#welcome(envelope)).catch((error) =>
        this.#problem(error),
      )
    }
  }

  async #welcome(envelope: WelcomeEnvelope) {
    const { conversationId: id, generation, seq, welcome } = envelope
    const current = this.#groups.get(id)
    const stale =
      current &&
      (current.generation > generation ||
        (current.generation === generation && current.cursor >= seq))
    if (!stale) {
      try {
        if (!this.conversations.has(id)) await this.#fetchDetail(id)
        const mls = this.#mls(id)
        let own: SavedKeyPackage | undefined
        for (const ref of mls.welcomeRefs(welcome)) {
          own ??= await this.#store.get<SavedKeyPackage>(`kp:${ref}`)
        }
        if (!own) throw new CryptoError("No matching key package")
        const state = await mls.join(welcome, own, id, generation)
        const rejoined =
          current !== undefined || (await this.#store.get(`rejoin:${id}`)) !== undefined
        await this.#saveGroup(
          id,
          { generation, state, cursor: seq, pending: null },
          { delete: [`rejoin:${id}`, ...(own.lastResort ? [] : [`kp:${own.ref}`])] },
        )
        if (rejoined) await this.#note(id, { type: "history-gap" })
        await this.#update(id, { ready: true })
      } catch (error) {
        if (error instanceof NetworkError) throw error
        await this.#rejoin(id)
      }
    }
    await this.api.deleteWelcome(envelope.id)
    if (this.#groups.has(id)) {
      await this.#pull(id)
      this.#acknowledge(id)
      // Anything written while the keys were missing can go out now.
      void this.#flushOutbox()
    }
  }

  /** Gives up on unusable group state and asks the other devices to add us again. */
  async #rejoin(id: string) {
    this.#groups.delete(id)
    await this.#store.write({ set: { [`rejoin:${id}`]: true }, delete: [`group:${id}`] })
    await this.#update(id, { ready: false })
    await this.api.rejoin(id)
  }

  async #pull(id: string): Promise<void> {
    for (;;) {
      const group = this.#groups.get(id)
      if (!group) return
      const page = await this.api.messages(id, group.cursor)
      const next = page.messages[0]
      if (page.lastSeq > group.cursor && next?.seq !== group.cursor + 1) return this.#rejoin(id)
      if (!next) return
      for (const message of page.messages) {
        if (!this.#groups.has(id)) return
        await this.#applyWire(id, message)
      }
    }
  }

  async #applyWire(id: string, wire: WireMessage) {
    const group = this.#groups.get(id)!
    // Somebody founded a new group because this one looked dead. A Welcome will follow.
    if (wire.generation !== group.generation) return this.#rejoin(id)
    const advanced: Group = { ...group, cursor: wire.seq }

    if (wire.senderDeviceId === this.#identity!.deviceId) {
      if (wire.kind === "commit") {
        if (group.pending?.clientId !== wire.clientId) return this.#rejoin(id)
        return this.#saveGroup(id, { ...advanced, state: group.pending.next, pending: null })
      }
      await this.#saveGroup(id, advanced)
      return this.#confirmSent(id, wire.clientId, wire.seq, Date.parse(wire.at))
    }

    let received
    try {
      received = await this.#mls(id).receive(group.state, wire.ciphertext, wire.clientId)
    } catch (error) {
      if (error instanceof NetworkError) throw error
      if (wire.kind === "commit") return this.#rejoin(id)
      await this.#saveGroup(id, advanced)
      return this.#note(id, { type: "unreadable" })
    }
    const next: Group = { ...advanced, state: received.state }
    if (received.kind === "commit") {
      // Whatever we were about to commit was built on an epoch that no longer exists.
      await this.#saveGroup(id, { ...next, pending: null })
      return this.#noteMembership(id, group.state, received.state, received.senderDeviceId)
    }
    const sender = this.#trust.owner(received.senderDeviceId)
    const parsed = contentSchema.safeParse(safeJson(received.plaintext))
    if (!sender || !parsed.success) {
      await this.#saveGroup(id, next)
      return this.#note(id, { type: "unreadable" })
    }
    await this.#receiveContent(id, next, sender, parsed.data, wire.seq, Date.parse(wire.at))
  }

  async #receiveContent(
    id: string,
    group: Group,
    senderId: string,
    content: Content,
    seq: number,
    at: number,
  ) {
    const conversation = this.conversations.get(id)!
    if (content.t === "history" || content.t === "moved") {
      const mine =
        conversation.detail.kind === "self" &&
        senderId === this.me?.id &&
        content.to === this.#identity!.deviceId
      if (!mine) return this.#saveGroup(id, group)
      if (content.t === "moved") {
        await this.#saveGroup(id, group)
        return this.#emit("history-moved", content)
      }
      // Noted down first, so closing the app halfway through doesn't lose a part.
      const key = `history:${String(seq).padStart(12, "0")}`
      await this.#saveGroup(id, group, { set: { [key]: content } })
      return void this.#takeHistory()
    }
    const result = await applyContent(
      {
        conversation,
        senderId,
        at,
        seq,
        order: seq,
        status: "sent",
        noticeId: crypto.randomUUID(),
      },
      content,
      (messageId) => this.#store.message(messageId),
    )
    // The new keys and what they decrypted are saved together, or not at all.
    await this.#saveGroup(id, group, { messages: result.changed })
    await this.#afterChange(id, result.changed, result.settings)
    const fresh = result.changed.find((m) => m.seq === seq && m.kind !== "notice")
    if (fresh && senderId !== this.me?.id) {
      this.#emit("incoming", { conversation: this.conversations.get(id)!, message: fresh })
    }
  }

  async #afterChange(id: string, changed: LocalMessage[], settings?: ConversationSettings) {
    for (const message of changed) {
      if (message.expiresAt)
        this.#expiring.set(message.id, { conversationId: id, at: message.expiresAt })
    }
    if (changed.some((message) => message.expiresAt)) await this.#saveExpiring()
    await this.#recount(id)
    if (changed.length > 0) this.#emit("messages", { conversationId: id, changed, removed: [] })
    await this.#update(id, settings ? { settings } : {})
  }

  async #noteMembership(id: string, before: GroupState, after: GroupState, byDevice?: string) {
    if (this.conversations.get(id)?.detail.kind !== "group") return
    const people = (state: GroupState) =>
      new Set([...groupDevices(state).keys()].map((device) => this.#trust.owner(device) ?? device))
    const [old, current] = [people(before), people(after)]
    const by = byDevice ? this.#trust.owner(byDevice) : undefined
    const added = [...current].filter((user) => !old.has(user))
    const removed = [...old].filter((user) => !current.has(user))
    if (added.length) await this.#note(id, { type: "added", userIds: added, ...(by && { by }) })
    if (removed.length) await this.#note(id, { type: "removed", userIds: removed })
  }

  async #note(id: string, value: Notice) {
    // A fraction keeps notices in arrival order between two real sequence numbers.
    const cursor = this.#groups.get(id)?.cursor ?? this.conversations.get(id)?.detail.lastSeq ?? 0
    const order = cursor + 0.0001 * ((this.#noticeCount++ % 9000) + 1)
    const message = notice(crypto.randomUUID(), id, order, Date.now(), value)
    await this.#store.write({ messages: [message] })
    await this.#afterChange(id, [message])
  }

  /**
   * Makes the MLS tree hold exactly the devices it should: removes revoked devices and people who
   * left, adds new ones, and founds the group when nobody holds it. Must run inside the lock.
   */
  async #reconcile(id: string): Promise<boolean> {
    for (let attempt = 0; attempt < COMMIT_ATTEMPTS && this.#running; attempt++) {
      await this.#pull(id)
      const detail = await this.#fetchDetail(id)
      if (!detail) return false
      const self = this.#identity!.deviceId
      const group = this.#groups.get(id)
      const roster = detail.devices.filter((device) => this.#trust.matches(device))
      const selfLive = roster.some((device) => device.id === self && device.live)
      const usable = group && group.generation === detail.generation && selfLive

      if (!usable) {
        if (selfLive) {
          // The server thinks we hold keys that we do not have, unless a Welcome is on its way.
          const waiting = await this.api.welcomes()
          if (waiting.some((welcome) => welcome.conversationId === id)) return false
          await this.#rejoin(id)
          continue
        }
        if (roster.some((device) => device.live)) return false
      } else if (group.cursor < detail.lastSeq) continue

      const base: Group = usable
        ? group
        : {
            generation: detail.generation + 1,
            state: await this.#mls(id).found(this.#identity!, id, detail.generation + 1),
            cursor: detail.lastSeq,
            pending: null,
          }
      const inTree = groupDevices(base.state)
      const expected = new Map(roster.map((device) => [device.id, device]))
      const remove = [...inTree.keys()].filter(
        (device) => device !== self && !expected.get(device)?.live,
      )
      const add = roster
        .filter((device) => device.id !== self && (!device.live || !inTree.has(device.id)))
        .map((device) => device.id)
      if (usable && remove.length === 0 && add.length === 0) return true

      const outcome = await this.#commit(id, base, !usable, add, remove)
      if (outcome === "done") {
        await this.#shareSettings(id, add)
        return true
      }
      await wait(50 + Math.random() * 200 * attempt)
    }
    return false
  }

  async #commit(id: string, base: Group, found: boolean, add: string[], remove: string[]) {
    const claimed = add.length > 0 ? await this.api.claim(id, add) : []
    const mls = this.#mls(id)
    const prepared = await mls.prepareCommit(base.state, { add: claimed, remove })
    const clientId = crypto.randomUUID()
    // Saved before sending: if we crash right after the server accepts, the next sync finishes it.
    const waiting: Group = {
      ...base,
      state: prepared.onReject,
      pending: { clientId, next: prepared.next },
    }
    if (!found) await this.#saveGroup(id, waiting)
    try {
      const { seq } = await this.api.commit(id, {
        clientId,
        found,
        generation: base.generation,
        epoch: epochOf(base.state),
        commit: prepared.commit,
        welcome: prepared.welcome,
        added: claimed.map((entry) => entry.deviceId),
        removed: remove.filter((device) => !add.includes(device)),
      })
      await this.#saveGroup(id, { ...base, state: prepared.next, cursor: seq, pending: null })
      if (!found)
        await this.#noteMembership(id, base.state, prepared.next, this.#identity!.deviceId)
      await this.#update(id, { ready: true })
      return "done"
    } catch (error) {
      if (!isConflict(error)) throw error
      if (!found) await this.#saveGroup(id, { ...waiting, pending: null })
      return "retry"
    }
  }

  /** Devices that just joined cannot read older messages, so the group's name is sent again. */
  async #shareSettings(id: string, added: string[]) {
    const { settings, detail } = this.conversations.get(id)!
    const { name, description, expiresIn } = settings
    if (added.length === 0 || (!name && !expiresIn)) return
    const mine = detail.members.find((member) => member.user.id === this.me?.id)
    if (detail.announceOnly && mine?.role === "member") return
    const content: Content = { t: "meta", name, description, expiresIn }
    await this.#queue(id, crypto.randomUUID(), content)
  }

  // ---- sending ----

  async #queue(conversationId: string, clientId: string, content: Content) {
    const entry: OutboxEntry = { clientId, conversationId, content, queuedAt: Date.now() }
    await this.#store.write({ set: { [`outbox:${clientId}`]: entry } })
    void this.#lock(conversationId, () => this.#deliver(entry)).catch((error) =>
      this.#problem(error),
    )
  }

  /** A request can fail while the socket stays up, so sending needs its own way to try again. */
  #retrySoon() {
    if (this.#retryTimer || !this.#running) return
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined
      void this.#flushOutbox()
    }, this.#retryDelay)
    this.#retryDelay = Math.min(this.#retryDelay * 2, 60_000)
  }

  async #flushOutbox() {
    const entries: OutboxEntry[] = []
    for (const key of await this.#store.keys("outbox:")) {
      const entry = await this.#store.get<OutboxEntry>(key)
      if (entry) entries.push(entry)
    }
    entries.sort((a, b) => a.queuedAt - b.queuedAt)
    await Promise.all(
      entries.map((entry) =>
        this.#lock(entry.conversationId, () => this.#deliver(entry)).catch((error) =>
          this.#problem(error),
        ),
      ),
    )
  }

  async #deliver(entry: OutboxEntry): Promise<void> {
    const { clientId, conversationId: id, content } = entry
    // Already delivered by an earlier run that shared this queue.
    if (!(await this.#store.get(`outbox:${clientId}`))) return
    try {
      for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt++) {
        if (!this.#groups.has(id) || attempt > 0) await this.#reconcile(id)
        const group = this.#groups.get(id)
        if (!group) break
        const sealed = await this.#mls(id).encrypt(group.state, JSON.stringify(content), clientId)
        const spent: Group = { ...group, state: sealed.state }
        // Saved before sending, so a crash can never encrypt two messages under one key.
        await this.#saveGroup(id, spent)
        try {
          const { seq, at } = await this.api.send(id, {
            clientId,
            generation: group.generation,
            epoch: epochOf(group.state),
            ciphertext: sealed.ciphertext,
          })
          if (seq === spent.cursor + 1) await this.#saveGroup(id, { ...spent, cursor: seq })
          this.#retryDelay = RETRY_MS
          await this.#confirmSent(id, clientId, seq, Date.parse(at))
          return
        } catch (error) {
          if (!isConflict(error)) throw error
        }
      }
      await this.#setStatus(clientId, "retrying")
      // Without keys it waits for a Welcome. With keys, the group just kept changing under us.
      if (this.#groups.has(id)) this.#retrySoon()
    } catch (error) {
      if (error instanceof ApiError && error.status !== 429 && error.status < 500) {
        await this.#store.write({ delete: [`outbox:${clientId}`] })
        const failed = await this.#setStatus(clientId, "failed", error.message)
        if (!failed) throw error
        return
      }
      await this.#setStatus(clientId, "retrying")
      this.#retrySoon()
      if (!(error instanceof NetworkError)) throw error
    }
  }

  async #confirmSent(id: string, clientId: string, seq: number, at: number) {
    await this.#store.write({ delete: [`outbox:${clientId}`] })
    const message = await this.#store.message(clientId)
    if (!message || message.seq !== null) return
    const confirmed: LocalMessage = {
      ...message,
      seq,
      order: seq,
      at,
      status: "sent",
      error: undefined,
    }
    await this.#store.write({ messages: [confirmed] })
    await this.#afterChange(id, [confirmed])
  }

  async #setStatus(id: string, status: LocalMessage["status"], error?: string) {
    const message = await this.#store.message(id)
    if (!message || message.seq !== null) return false
    const updated: LocalMessage = { ...message, status, error }
    await this.#store.write({ messages: [updated] })
    await this.#afterChange(message.conversationId, [updated])
    return true
  }

  /** Applies a change here first, then encrypts and sends it. */
  async #submit(conversationId: string, content: ChatContent) {
    const conversation = this.conversations.get(conversationId)
    if (!conversation || conversation.left) throw new Error("You're no longer in this conversation")
    const clientId = "id" in content ? content.id : crypto.randomUUID()
    const result = await applyContent(
      {
        conversation,
        senderId: this.me!.id,
        at: Date.now(),
        seq: null,
        order: PENDING_ORDER + Date.now(),
        status: "sending",
        noticeId: crypto.randomUUID(),
      },
      content,
      (id) => this.#store.message(id),
    )
    await this.#store.write({ messages: result.changed })
    await this.#afterChange(conversationId, result.changed, result.settings)
    await this.#queue(conversationId, clientId, content)
    return clientId
  }

  sendText(conversationId: string, body: string, replyTo?: string, forwarded?: boolean) {
    const expiresIn = this.conversations.get(conversationId)?.settings.expiresIn ?? null
    return this.#submit(conversationId, {
      t: "text",
      id: crypto.randomUUID(),
      body,
      expiresIn,
      ...(replyTo && { replyTo }),
      ...(forwarded && { forwarded }),
    })
  }

  async sendFile(
    conversationId: string,
    file: Omit<Attachment, "blobId" | "key" | "iv" | "size"> & { data: Uint8Array },
    options: {
      caption?: string
      replyTo?: string | undefined
      forwarded?: boolean
      onProgress?: Progress
      signal?: AbortSignal
    } = {},
  ) {
    const { data, ...meta } = file
    const sealed = await encryptFile(data)
    const blobId = await this.api.upload(sealed.data, conversationId, options)
    const attachment: Attachment = {
      ...meta,
      blobId,
      key: sealed.key,
      iv: sealed.iv,
      size: data.length,
    }
    await this.#store.write({ set: { [`file:${blobId}`]: data } })
    return this.#submit(conversationId, {
      t: "file",
      id: crypto.randomUUID(),
      body: options.caption ?? "",
      file: attachment,
      expiresIn: this.conversations.get(conversationId)?.settings.expiresIn ?? null,
      ...(options.replyTo && { replyTo: options.replyTo }),
      ...(options.forwarded && { forwarded: true }),
    })
  }

  /** Decrypted files are cached here because the server deletes its copy after 30 days. */
  async openFile(
    file: Attachment,
    options: { onProgress?: Progress; signal?: AbortSignal } = {},
  ): Promise<Uint8Array> {
    const cached = await this.#store.get<Uint8Array>(`file:${file.blobId}`)
    if (cached) return cached
    const sealed = await this.api.download(file.blobId, options)
    const data = await decryptFile(sealed, file.key, file.iv)
    await this.#store.write({ set: { [`file:${file.blobId}`]: data } })
    return data
  }

  async forward(message: LocalMessage, toConversationId: string) {
    if (!message.file) return this.sendText(toConversationId, message.body, undefined, true)
    const { blobId: _blobId, key: _key, iv: _iv, size: _size, ...meta } = message.file
    const data = await this.openFile(message.file)
    return this.sendFile(
      toConversationId,
      { ...meta, data },
      { caption: message.body, forwarded: true },
    )
  }

  edit = (m: LocalMessage, body: string) =>
    this.#submit(m.conversationId, { t: "edit", target: m.id, body })
  deleteForEveryone = (m: LocalMessage) =>
    this.#submit(m.conversationId, { t: "delete", target: m.id })
  react = (m: LocalMessage, emoji: string) =>
    this.#submit(m.conversationId, {
      t: "react",
      target: m.id,
      emoji,
      on: !m.reactions[emoji]?.includes(this.me!.id),
    })
  pin = (m: LocalMessage, on: boolean) =>
    this.#submit(m.conversationId, { t: "pin", target: m.id, on })
  setGroupInfo = (
    conversationId: string,
    info: Pick<ConversationSettings, "name" | "description" | "expiresIn">,
  ) => this.#submit(conversationId, { t: "meta", ...info })

  async retry(message: LocalMessage) {
    const base = {
      id: message.id,
      expiresIn: this.conversations.get(message.conversationId)?.settings.expiresIn ?? null,
      ...(message.replyTo && { replyTo: message.replyTo }),
      ...(message.forwarded && { forwarded: true }),
    }
    const content: ChatContent = message.file
      ? { t: "file", ...base, body: message.body, file: message.file }
      : { t: "text", ...base, body: message.body }
    await this.#setStatus(message.id, "sending")
    await this.#queue(message.conversationId, message.id, content)
  }

  async deleteLocally(message: LocalMessage) {
    await this.#store.write({
      deleteMessages: [message.id],
      delete: [`outbox:${message.id}`, ...(message.file ? [`file:${message.file.blobId}`] : [])],
    })
    this.#expiring.delete(message.id)
    await this.#recount(message.conversationId)
    this.#emit("messages", {
      conversationId: message.conversationId,
      changed: [],
      removed: [message.id],
    })
    this.#emit("conversations", undefined)
  }

  typing = (conversationId: string) => this.#socket.send({ t: "typing", conversationId })

  async markRead(conversationId: string) {
    const conversation = this.conversations.get(conversationId)
    const group = this.#groups.get(conversationId)
    if (!conversation?.unread || !group) return
    const seq = group.cursor
    await this.#onReceipt({ t: "receipt", conversationId, userId: this.me!.id, readSeq: seq })
    await this.api.read(conversationId, seq)
  }

  // ---- conversations ----

  messages = (conversationId: string, before = Infinity, limit = 60) =>
    this.#store.messages(conversationId, before, limit)
  message = (id: string) => this.#store.message(id)

  async open(body: CreateConversationBody, info?: { name: string; description: string }) {
    const detail = await this.api.createConversation(body)
    await this.#adopt(detail)
    await this.#lock(detail.id, () => this.#reconcile(detail.id))
    if (info) await this.setGroupInfo(detail.id, { ...info, expiresIn: null })
    this.#emit("conversations", undefined)
    return detail.id
  }

  /** Runs a membership change, then brings the group's keys in line with it. */
  async change(conversationId: string, action: () => Promise<unknown>) {
    await action()
    await this.#lock(conversationId, () => this.#reconcile(conversationId))
  }

  async setLocal(conversationId: string, change: Partial<ConversationSettings>) {
    const conversation = this.conversations.get(conversationId)
    if (conversation) {
      await this.#update(conversationId, { settings: { ...conversation.settings, ...change } })
    }
  }

  async forget(conversationId: string) {
    const messages = await this.#store.messages(conversationId, Infinity, Infinity)
    this.#groups.delete(conversationId)
    this.conversations.delete(conversationId)
    await this.#store.write({
      deleteMessages: messages.map((message) => message.id),
      delete: [
        ...["group", "detail", "settings", "left"].map((kind) => `${kind}:${conversationId}`),
        ...messages.flatMap((m) => (m.file ? [`file:${m.file.blobId}`] : [])),
      ],
    })
    this.#emit("conversations", undefined)
  }

  /** Search runs here, because the server has nothing it could search. */
  async search(query: string, conversationId?: string): Promise<LocalMessage[]> {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return []
    const all = conversationId
      ? await this.#store.messages(conversationId, Infinity, Infinity)
      : await this.#store.allMessages()
    return all
      .filter(
        (m) =>
          m.kind !== "notice" &&
          (m.body.toLocaleLowerCase().includes(needle) ||
            m.file?.name.toLocaleLowerCase().includes(needle)),
      )
      .sort((a, b) => b.at - a.at)
      .slice(0, 100)
  }

  // ---- verification ----

  async safetyNumber(conversationId: string): Promise<string[]> {
    const { detail } = this.conversations.get(conversationId)!
    return safetyNumber(this.#trust.describe(detail.devices))
  }
  isVerified = (userId: string) => this.#trust.verified(userId)
  async setVerified(userId: string, value: boolean) {
    await this.#trust.setVerified(userId, value)
    this.#emit("conversations", undefined)
  }

  // ---- backup ----

  async exportBackup() {
    const settings: Backup["settings"] = {}
    for (const [id, conversation] of this.conversations) settings[id] = conversation.settings
    const mail = [...this.mail.all.values()]
    const backup: Backup = { messages: await this.#store.allMessages(), settings, mail }
    return sealBackup(JSON.stringify(backup))
  }

  importBackup = async (file: string, key: string) =>
    this.#merge(JSON.parse(await openBackup(file, key)) as Backup)

  /** Adds messages this device does not have. Nothing already here is overwritten. */
  async #merge(backup: Backup): Promise<number> {
    const known = new Set((await this.#store.allMessages()).map((message) => message.id))
    const missing: LocalMessage[] = []
    for (const message of backup.messages) {
      if (message.expiresAt && message.expiresAt < Date.now()) continue
      if (known.has(message.id)) continue
      const pending = message.status !== "sent"
      missing.push(pending ? { ...message, status: "failed" } : message)
      if (message.expiresAt) {
        this.#expiring.set(message.id, {
          conversationId: message.conversationId,
          at: message.expiresAt,
        })
      }
    }
    await this.#store.write({ messages: missing })
    await this.#saveExpiring()
    for (const [id, settings] of Object.entries(backup.settings)) {
      const current = this.conversations.get(id)?.settings
      if (current && !current.name) await this.#update(id, { settings })
    }
    for (const id of this.conversations.keys()) await this.#recount(id)
    this.#emit("conversations", undefined)
    return missing.length + (await this.mail.merge(backup.mail ?? []))
  }

  /** Sends the messages, mail, settings and files on this device to another one of mine. */
  async sendHistory(to: string, onProgress: Progress = () => undefined) {
    const saved = [...this.conversations.values()].find(({ detail }) => detail.kind === "self")
    const id = saved?.id ?? (await this.open({ kind: "self" }))
    // The other device can only read what is sent after it joined.
    await this.#lock(id, () => this.#reconcile(id))
    const { detail } = this.conversations.get(id)!
    if (!detail.devices.some((device) => device.id === to && device.live)) {
      throw new Error("That device isn't ready yet. Keep Whispr open on it and try again.")
    }
    const send = async (data: Uint8Array, last: boolean, files?: History["files"]) => {
      const { data: sealed, ...keys } = await encryptFile(data)
      const part = { ...keys, blobId: await this.api.upload(sealed, id) }
      const from = this.#identity!.deviceId
      const content: Content = { t: "history", from, to, part, last, ...(files && { files }) }
      await this.#queue(id, crypto.randomUUID(), content)
    }

    const keys = await this.#store.keys("file:")
    let pack: Uint8Array[] = []
    let files: [string, number][] = []
    let size = 0
    const sendPack = async () => {
      if (files.length > 0) {
        await send(new Uint8Array(await new Blob(pack as BlobPart[]).arrayBuffer()), false, files)
      }
      pack = []
      files = []
      size = 0
    }
    for (const [index, key] of keys.entries()) {
      const data = await this.#store.get<Uint8Array>(key)
      if (!data) continue
      if (size + data.length > limits.attachmentBytes || files.length === HISTORY_FILES) {
        await sendPack()
      }
      pack.push(data)
      files.push([key.slice("file:".length), data.length])
      size += data.length
      onProgress((index + 1) / (keys.length + 1))
    }
    await sendPack()

    const settings: Backup["settings"] = {}
    for (const [key, conversation] of this.conversations) settings[key] = conversation.settings
    const parts: Record<"messages" | "mail", string[]>[] = [{ messages: [], mail: [] }]
    let chars = 0
    const add = (kind: "messages" | "mail", entry: LocalMessage | Mail) => {
      const json = JSON.stringify(entry)
      if (chars + json.length > HISTORY_CHARS) {
        parts.push({ messages: [], mail: [] })
        chars = 0
      }
      parts.at(-1)![kind].push(json)
      chars += json.length + 1
    }
    for (const message of await this.#store.allMessages()) add("messages", message)
    for (const mail of this.mail.all.values()) add("mail", mail)
    for (const [index, { messages, mail }] of parts.entries()) {
      const json = `{"messages":[${messages.join()}],"mail":[${mail.join()}],"settings":${JSON.stringify(index ? {} : settings)}}`
      await send(new TextEncoder().encode(json), index === parts.length - 1)
    }
    onProgress(1)
  }

  /** Works through the parts another device sent, in the order they were sent. */
  #takeHistory = () =>
    this.#lock("history", async () => {
      for (const key of (await this.#store.keys("history:")).sort()) {
        const entry = await this.#store.get<History>(key)
        if (!entry) continue
        const { part, files, from, last } = entry
        const so = (await this.#store.get<{ added: number; missing: number }>(
          "history-so-far",
        )) ?? {
          added: 0,
          missing: 0,
        }
        const set: Record<string, unknown> = {}
        try {
          const data = await decryptFile(await this.api.download(part.blobId), part.key, part.iv)
          if (files) {
            let offset = 0
            for (const [id, length] of files) {
              set[`file:${id}`] = data.slice(offset, (offset += length))
            }
          } else {
            so.added += await this.#merge(JSON.parse(new TextDecoder().decode(data)) as Backup)
          }
        } catch (error) {
          // It stays on the list, and the next time we're online it is tried again.
          if (
            error instanceof NetworkError ||
            (error instanceof ApiError && error.status !== 404)
          ) {
            return
          }
          so.missing++
        }
        await this.#store.write({
          set: { ...set, ...(!last && { "history-so-far": so }) },
          delete: [key, ...(last ? ["history-so-far"] : [])],
        })
        await this.api.deleteBlob(part.blobId).catch(() => undefined)
        if (!last) continue
        const saved = [...this.conversations.values()].find(({ detail }) => detail.kind === "self")
        if (saved) {
          await this.#queue(saved.id, crypto.randomUUID(), { t: "moved", to: from, ...so })
        }
        this.#emit("history-arrived", so)
      }
    }).catch((error: unknown) => this.#problem(error))

  // ---- upkeep ----

  async #refillKeyPackages() {
    const { left, oldest } = await this.api.keyPackageStatus()
    const old = oldest !== null && Date.parse(oldest) < Date.now() - 45 * DAY
    if (left >= 10 && !old) return
    const { save, upload } = await this.#makeKeyPackages(this.#identity!)
    const expired: string[] = []
    for (const key of await this.#store.keys("kp:")) {
      const saved = await this.#store.get<SavedKeyPackage>(key)
      if (saved && saved.createdAt < Date.now() - 90 * DAY) expired.push(key)
    }
    await this.#store.write({ set: save, delete: expired })
    await this.api.putKeyPackages(upload)
  }

  #saveExpiring = () => this.#store.write({ set: { expiring: [...this.#expiring] } })

  async #expire() {
    const due = [...this.#expiring].filter(([, entry]) => entry.at <= Date.now())
    if (due.length === 0) return
    for (const [id, { conversationId }] of due) {
      this.#expiring.delete(id)
      const message = await this.#store.message(id)
      if (message) await this.deleteLocally(message)
      else this.#emit("messages", { conversationId, changed: [], removed: [id] })
    }
    await this.#saveExpiring()
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
