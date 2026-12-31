import { invoke } from "@tauri-apps/api/core"
import { bytesToBase64 } from "@whispr/crypto"
import type { LocalMessage, Store, StoreWrite } from "@whispr/sdk"
import { sealer, type Sealed } from "./seal.ts"

const IV = 12
const android = /Android/.test(navigator.userAgent)

/**
 * The installed app's store: one SQLite file that no browser cleans up. Records are sealed here, so
 * the database only ever sees names, ids and sort order.
 */
export class NativeStore implements Store {
  readonly #box: ReturnType<typeof sealer>

  private constructor(key: CryptoKey) {
    this.#box = sealer(key)
  }

  static async open(): Promise<NativeStore> {
    const raw = await invoke<ArrayBuffer>("store_key")
    const uses = ["encrypt", "decrypt"] as const
    return new NativeStore(await crypto.subtle.importKey("raw", raw, "AES-GCM", false, uses))
  }

  #open<T>(record: Uint8Array<ArrayBuffer>) {
    return this.#box.open<T>({ iv: record.subarray(0, IV), data: record.subarray(IV) })
  }
  /** No record is ever empty, so an empty answer means it isn't there. */
  async #one<T>(command: string, name: Record<string, string>): Promise<T | undefined> {
    const record = new Uint8Array(await invoke<ArrayBuffer>(command, name))
    return record.length > 0 ? this.#open<T>(record) : undefined
  }
  /** Each record follows its own length. */
  async #many(command: string, query?: Record<string, unknown>): Promise<LocalMessage[]> {
    const packed = await invoke<ArrayBuffer>(command, query)
    const view = new DataView(packed)
    const opened: Promise<LocalMessage>[] = []
    for (let at = 0; at < packed.byteLength;) {
      const length = view.getUint32(at, true)
      opened.push(this.#open<LocalMessage>(new Uint8Array(packed, at + 4, length)))
      at += 4 + length
    }
    return Promise.all(opened)
  }

  get = <T>(name: string) => this.#one<T>("store_get", { name })
  keys = (prefix: string) => invoke<string[]>("store_names", { prefix })
  message = (id: string) => this.#one<LocalMessage>("store_message", { id })
  // JSON has no infinity. The database reads null as "no limit".
  messages = (conversation: string, before: number, limit: number) =>
    this.#many("store_messages", {
      conversation,
      before: Number.isFinite(before) ? before : null,
      limit: Number.isFinite(limit) ? limit : null,
    })
  allMessages = () => this.#many("store_all_messages")
  clear = () => invoke<void>("store_clear")

  async write(change: StoreWrite) {
    const seal = (value: unknown) => this.#box.seal(value)
    const messages = change.messages ?? []
    const [values, texts] = await Promise.all([
      Promise.all(
        Object.entries(change.set ?? {}).map(async ([k, v]) => [k, await seal(v)] as const),
      ),
      Promise.all(messages.map(seal)),
    ])
    const size = ({ data }: Sealed) => IV + data.byteLength
    const header = new TextEncoder().encode(
      JSON.stringify({
        set: values.map(([name, sealed]) => [name, size(sealed)]),
        delete: change.delete ?? [],
        messages: messages.map((m, i) => [m.id, m.conversationId, m.order, size(texts[i]!)]),
        deleteMessages: change.deleteMessages ?? [],
      }),
    )
    const length = new Uint8Array(4)
    new DataView(length.buffer).setUint32(0, header.length, true)
    const records = [...values.map(([, sealed]) => sealed), ...texts]
    const frame = new Uint8Array(
      await new Blob([
        length,
        header,
        ...records.flatMap(({ iv, data }) => [iv, data]),
      ]).arrayBuffer(),
    )
    await invoke("store_write", android ? { frame: bytesToBase64(frame) } : frame)
  }
}
