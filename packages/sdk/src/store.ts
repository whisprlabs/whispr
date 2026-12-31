import type { LocalMessage } from "./types.ts"

export interface StoreWrite {
  set?: Record<string, unknown>
  delete?: string[]
  messages?: LocalMessage[]
  deleteMessages?: string[]
}

export interface Store {
  get<T>(key: string): Promise<T | undefined>
  keys(prefix: string): Promise<string[]>
  /** All or nothing. Group state and the message it decrypted must never be saved apart. */
  write(change: StoreWrite): Promise<void>
  message(id: string): Promise<LocalMessage | undefined>
  /** Newest first, strictly older than `before`. */
  messages(conversationId: string, before: number, limit: number): Promise<LocalMessage[]>
  allMessages(): Promise<LocalMessage[]>
  clear(): Promise<void>
}

export class MemoryStore implements Store {
  readonly #values = new Map<string, unknown>()
  readonly #messages = new Map<string, LocalMessage>()

  get<T>(key: string) {
    return Promise.resolve(structuredClone(this.#values.get(key)) as T | undefined)
  }
  keys(prefix: string) {
    return Promise.resolve([...this.#values.keys()].filter((key) => key.startsWith(prefix)))
  }
  write(change: StoreWrite) {
    const copy = structuredClone(change)
    for (const [key, value] of Object.entries(copy.set ?? {})) this.#values.set(key, value)
    for (const key of copy.delete ?? []) this.#values.delete(key)
    for (const message of copy.messages ?? []) this.#messages.set(message.id, message)
    for (const id of copy.deleteMessages ?? []) this.#messages.delete(id)
    return Promise.resolve()
  }
  message(id: string) {
    return Promise.resolve(structuredClone(this.#messages.get(id)))
  }
  messages(conversationId: string, before: number, limit: number) {
    const found = [...this.#messages.values()]
      .filter((m) => m.conversationId === conversationId && m.order < before)
      .sort((a, b) => b.order - a.order)
      .slice(0, limit)
    return Promise.resolve(structuredClone(found))
  }
  allMessages() {
    return Promise.resolve(structuredClone([...this.#messages.values()]))
  }
  clear() {
    this.#values.clear()
    this.#messages.clear()
    return Promise.resolve()
  }
}
