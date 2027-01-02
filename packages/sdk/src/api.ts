import type {
  AccountView,
  AdminOverview,
  ApiErrorBody,
  AuditEntry,
  AuthResult,
  ClaimedKeyPackage,
  Contact,
  ConversationDetail,
  CreateConversationBody,
  Device,
  EmailBody,
  MailEnvelope,
  MailRoster,
  MailSettings,
  Me,
  MessagePage,
  NewDevice,
  NewPasskey,
  Passkey,
  ProfileBody,
  OfficialInbox,
  PublicUser,
  ReportBody,
  ReportView,
  SendResult,
  UsedPasskey,
  WaitingMail,
  WelcomeEnvelope,
} from "@whispr/protocol"

export interface Transport {
  /** Origin of the server, without a trailing slash. */
  url: string
  /** Sent with every request. */
  headers?: () => Record<string, string>
  fetch: typeof fetch
  openSocket: (url: string) => WebSocket
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}
/** The request never got an answer, so it is safe to retry with the same client id. */
export class NetworkError extends Error {
  constructor() {
    super("Can't reach Whispr. Check your connection.")
  }
}

export type Progress = (fraction: number) => void

export interface RecoverByEmail {
  username: string
  emailCode: string
  newPassword: string
  /** From the authenticator app. */
  code?: string
}
export class Api {
  readonly #transport: Transport

  constructor(transport: Transport) {
    this.#transport = transport
  }

  async #request(method: string, path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response
    try {
      const { fetch: send, url, headers } = this.#transport
      response = await send(`${url}/api/v1${path}`, {
        ...init,
        headers: { ...headers?.(), ...(init.headers as Record<string, string>) },
        method,
        credentials: "same-origin",
      })
    } catch (error) {
      if ((error as Error).name === "AbortError") throw error
      throw new NetworkError()
    }
    if (response.ok) return response
    if (response.status >= 502) throw new NetworkError()
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null
    throw new ApiError(
      response.status,
      body?.error.code ?? "internal",
      body?.error.message ?? "Something went wrong",
    )
  }

  async #json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.#request(
      method,
      path,
      body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { "content-type": "application/json" } },
    )
    return (await response.json()) as T
  }

  register = (body: {
    username: string
    displayName: string
    password: string
    device: NewDevice
  }) => this.#json<AuthResult>("POST", "/auth/register", body)
  login = (body: { username: string; password: string; code?: string; device: NewDevice }) =>
    this.#json<AuthResult>("POST", "/auth/login", body)
  passkeyLoginOptions = () =>
    this.#json<PublicKeyCredentialRequestOptionsJSON>("POST", "/auth/passkey/options")
  passkeyLogin = (body: { passkey: UsedPasskey; device: NewDevice }) =>
    this.#json<AuthResult>("POST", "/auth/passkey", body)
  recover = (body: { username: string; code: string; newPassword: string; device: NewDevice }) =>
    this.#json<AuthResult>("POST", "/auth/recover", body)
  sendRecoveryCode = (username: string, email: string) =>
    this.#json("POST", "/auth/recover/email/code", { username, email })
  recoverByEmail = (body: RecoverByEmail & { device: NewDevice }) =>
    this.#json<AuthResult>("POST", "/auth/recover/email", body)
  logout = () => this.#json("POST", "/auth/logout")

  me = () => this.#json<Me>("GET", "/me")
  updateMe = (body: ProfileBody) => this.#json<Me>("PATCH", "/me", body)
  changePassword = (password: string, newPassword: string) =>
    this.#json("POST", "/me/password", { password, newPassword })
  newRecoveryCodes = (password: string) =>
    this.#json<{ codes: string[] }>("POST", "/me/recovery-codes", { password })
  turnOnTwoStep = (body: { password: string; secret: string; code: string }) =>
    this.#json("PUT", "/me/two-step", body)
  turnOffTwoStep = (password: string) => this.#json("POST", "/me/two-step/off", { password })
  addRecoveryEmail = (password: string, email: string) =>
    this.#json("POST", "/me/recovery-email", { password, email })
  confirmRecoveryEmail = (emailCode: string) =>
    this.#json("POST", "/me/recovery-email/confirm", { emailCode })
  removeRecoveryEmail = (password: string) =>
    this.#json("POST", "/me/recovery-email/off", { password })
  passkeys = () => this.#json<Passkey[]>("GET", "/me/passkeys")
  passkeyOptions = (password: string) =>
    this.#json<PublicKeyCredentialCreationOptionsJSON>("POST", "/me/passkeys/options", { password })
  addPasskey = (body: { name: string; passkey: NewPasskey }) =>
    this.#json("POST", "/me/passkeys", body)
  removePasskey = (id: string) => this.#json("DELETE", `/me/passkeys/${id}`)
  deleteAccount = (password: string) => this.#json("POST", "/me/delete", { password })

  devices = () => this.#json<Device[]>("GET", "/devices")
  approveDevice = (id: string) => this.#json("POST", `/devices/${id}/approve`)
  revokeDevice = (id: string) => this.#json("DELETE", `/devices/${id}`)
  takeover = (password: string) => this.#json("POST", "/devices/takeover", { password })
  keyPackageStatus = () =>
    this.#json<{ left: number; oldest: string | null }>("GET", "/key-packages")
  putKeyPackages = (keys: Pick<NewDevice, "keyPackages" | "lastResort">) =>
    this.#json("PUT", "/key-packages", keys)

  lookup = (username: string) =>
    this.#json<PublicUser>("GET", `/users/lookup?username=${encodeURIComponent(username)}`)
  contacts = () => this.#json<Contact[]>("GET", "/contacts")
  removeContact = (id: string) => this.#json("DELETE", `/contacts/${id}`)
  blocks = () => this.#json<PublicUser[]>("GET", "/blocks")
  block = (id: string) => this.#json("PUT", `/blocks/${id}`)
  unblock = (id: string) => this.#json("DELETE", `/blocks/${id}`)
  official = () => this.#json<OfficialInbox>("GET", "/official")
  readOfficial = () => this.#json("POST", "/official/read")
  report = (body: ReportBody) => this.#json("POST", "/reports", body)

  conversations = () => this.#json<ConversationDetail[]>("GET", "/conversations")
  conversation = (id: string) => this.#json<ConversationDetail>("GET", `/conversations/${id}`)
  createConversation = (body: CreateConversationBody) =>
    this.#json<ConversationDetail>("POST", "/conversations", body)
  setAnnounceOnly = (id: string, announceOnly: boolean) =>
    this.#json<ConversationDetail>("PATCH", `/conversations/${id}`, { announceOnly })
  addMembers = (id: string, userIds: string[]) =>
    this.#json<ConversationDetail>("POST", `/conversations/${id}/members`, { userIds })
  setRole = (id: string, userId: string, role: "admin" | "member") =>
    this.#json<ConversationDetail>("PATCH", `/conversations/${id}/members/${userId}`, { role })
  removeMember = (id: string, userId: string) =>
    this.#json("DELETE", `/conversations/${id}/members/${userId}`)
  accept = (id: string) => this.#json<ConversationDetail>("POST", `/conversations/${id}/accept`)
  decline = (id: string) => this.#json("POST", `/conversations/${id}/decline`)

  send = (id: string, body: object) =>
    this.#json<SendResult>("POST", `/conversations/${id}/messages`, body)
  commit = (id: string, body: object) =>
    this.#json<SendResult>("POST", `/conversations/${id}/commits`, body)
  messages = (id: string, after: number) =>
    this.#json<MessagePage>("GET", `/conversations/${id}/messages?after=${after}&limit=200`)
  claim = (id: string, deviceIds: string[]) =>
    this.#json<ClaimedKeyPackage[]>("POST", `/conversations/${id}/claim`, { deviceIds })
  rejoin = (id: string) => this.#json("POST", `/conversations/${id}/rejoin`)
  read = (id: string, seq: number) => this.#json("POST", `/conversations/${id}/read`, { seq })
  welcomes = () => this.#json<WelcomeEnvelope[]>("GET", "/welcomes")
  deleteWelcome = (id: string) => this.#json("DELETE", `/welcomes/${id}`)

  adminOverview = () => this.#json<AdminOverview>("GET", "/admin/overview")
  adminReports = () => this.#json<ReportView[]>("GET", "/admin/reports")
  adminResolve = (id: string, body: object) =>
    this.#json("POST", `/admin/reports/${id}/resolve`, body)
  adminUsers = (q: string) =>
    this.#json<(PublicUser & { suspended: boolean; role: string; createdDay: string })[]>(
      "GET",
      `/admin/users?q=${encodeURIComponent(q)}`,
    )
  adminUser = (id: string) => this.#json<AccountView>("GET", `/admin/users/${id}`)
  adminModerate = (id: string, body: object) =>
    this.#json("POST", `/admin/users/${id}/moderate`, body)
  adminSuspend = (id: string, body: object) =>
    this.#json("POST", `/admin/users/${id}/suspend`, body)
  adminAudit = () => this.#json<AuditEntry[]>("GET", "/admin/audit")

  putMailKey = (body: { key: string; signature: string }) => this.#json("PUT", "/mail/key", body)
  mailRoster = (userIds: string[]) => this.#json<MailRoster>("POST", "/mail/roster", { userIds })
  mail = () => this.#json<WaitingMail[]>("GET", "/mail")
  deleteMail = (id: string) => this.#json("DELETE", `/mail/${id}`)
  setMailAddress = (on: boolean) => this.#json<MailSettings>("PUT", "/mail/address", { on })
  mailBody = async (id: string) =>
    new Uint8Array(await (await this.#request("GET", `/mail/${id}`)).arrayBuffer())
  /** To normal addresses, readable for the server. */
  sendEmail = (body: EmailBody) => this.#json<{ messageId: string }>("POST", "/mail/email", body)
  async sendMail(envelope: MailEnvelope, sealed: Uint8Array): Promise<{ at: string }> {
    const head = new TextEncoder().encode(JSON.stringify(envelope))
    const body = new Uint8Array(4 + head.length + sealed.length)
    new DataView(body.buffer).setUint32(0, head.length, true)
    body.set(head, 4)
    body.set(sealed, 4 + head.length)
    const headers = { "content-type": "application/octet-stream" }
    const response = await this.#request("POST", "/mail", { body, headers })
    return (await response.json()) as { at: string }
  }

  /** Uploads bytes that are already encrypted, or an avatar when there is no conversation. */
  async upload(
    data: Uint8Array<ArrayBuffer>,
    conversationId: string | null,
    options: { onProgress?: Progress | undefined; signal?: AbortSignal | undefined } = {},
  ): Promise<string> {
    const path = conversationId ? `/blobs?conversationId=${conversationId}` : "/blobs"
    const { onProgress, signal } = options
    // Only XMLHttpRequest reports how much of an upload has been sent.
    if (onProgress && typeof XMLHttpRequest !== "undefined") {
      return this.#uploadWithProgress(path, data, onProgress, signal)
    }
    const response = await this.#request("POST", path, {
      body: data,
      headers: { "content-type": "application/octet-stream" },
      signal: signal ?? null,
    })
    return ((await response.json()) as { id: string }).id
  }

  #uploadWithProgress(
    path: string,
    data: Uint8Array<ArrayBuffer>,
    onProgress: Progress,
    signal?: AbortSignal,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest()
      request.open("POST", `${this.#transport.url}/api/v1${path}`)
      const headers = { ...this.#transport.headers?.(), "content-type": "application/octet-stream" }
      for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value)
      request.responseType = "json"
      request.upload.onprogress = (event) => onProgress(event.loaded / data.length)
      request.onerror = () => reject(new NetworkError())
      request.onabort = () => reject(new DOMException("Cancelled", "AbortError"))
      request.onload = () => {
        const body = request.response as ({ id: string } & Partial<ApiErrorBody>) | null
        if (request.status === 200 && body) return resolve(body.id)
        const { code = "internal", message = "Upload failed" } = body?.error ?? {}
        reject(new ApiError(request.status, code, message))
      }
      signal?.addEventListener("abort", () => request.abort(), { once: true })
      request.send(data)
    })
  }

  async download(
    id: string,
    options: { onProgress?: Progress | undefined; signal?: AbortSignal | undefined } = {},
  ): Promise<Uint8Array> {
    const response = await this.#request("GET", `/blobs/${id}`, { signal: options.signal ?? null })
    const total = Number(response.headers.get("content-length"))
    if (!options.onProgress || !response.body || !total) {
      return new Uint8Array(await response.arrayBuffer())
    }
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let loaded = 0
    const reader = response.body.getReader()
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(part.value)
      loaded += part.value.length
      options.onProgress(loaded / total)
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer())
  }

  deleteBlob = (id: string) => this.#json("DELETE", `/blobs/${id}`)

  socketUrl = () => `${this.#transport.url.replace(/^http/, "ws")}/api/v1/ws`
  openSocket = () => this.#transport.openSocket(this.socketUrl())
}
