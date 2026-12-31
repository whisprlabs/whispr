import { base64ToBytes, bytesToBase64 } from "@whispr/crypto"
import type { LocalMessage, Store, StoreWrite } from "@whispr/sdk"
import { openDB, type DBSchema, type IDBPDatabase } from "idb"

interface Sealed {
  iv: Uint8Array<ArrayBuffer>
  data: ArrayBuffer
}
interface Schema extends DBSchema {
  secrets: { key: string; value: CryptoKey }
  values: { key: string; value: Sealed }
  messages: {
    key: string
    value: Sealed & { id: string; conversationId: string; order: number }
    indexes: { timeline: [string, number] }
  }
}

const RAW = 1
const JSON_VALUE = 0

function serialize(value: unknown): Uint8Array<ArrayBuffer> {
  const raw = value instanceof Uint8Array
  const body = raw
    ? value
    : new TextEncoder().encode(
        JSON.stringify(value, (_key, item: unknown) =>
          item instanceof Uint8Array ? { $bytes: bytesToBase64(item) } : item,
        ),
      )
  const bytes = new Uint8Array(body.length + 1)
  bytes[0] = raw ? RAW : JSON_VALUE
  bytes.set(body, 1)
  return bytes
}

function deserialize(bytes: Uint8Array): unknown {
  if (bytes[0] === RAW) return bytes.slice(1)
  return JSON.parse(new TextDecoder().decode(bytes.subarray(1)), (_key, item: unknown) =>
    item && typeof item === "object" && "$bytes" in item
      ? base64ToBytes(item.$bytes as string)
      : item,
  )
}

/**
 * Everything is sealed with a key the browser will not export. That protects a copied profile
 * folder, not a device somebody else controls. Only ids and sort order are readable.
 */
export class IdbStore implements Store {
  readonly #db: IDBPDatabase<Schema>
  readonly #key: CryptoKey

  private constructor(db: IDBPDatabase<Schema>, key: CryptoKey) {
    this.#db = db
    this.#key = key
  }

  static async open(name = "whispr"): Promise<IdbStore> {
    const db = await openDB<Schema>(name, 1, {
      upgrade(database) {
        database.createObjectStore("secrets")
        database.createObjectStore("values")
        database
          .createObjectStore("messages", { keyPath: "id" })
          .createIndex("timeline", ["conversationId", "order"])
      },
    })
    let key = await db.get("secrets", "local")
    if (!key) {
      key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ])
      await db.put("secrets", key, "local")
    }
    return new IdbStore(db, key)
  }

  async #seal(value: unknown): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.#key, serialize(value))
    return { iv, data }
  }
  async #open<T>({ iv, data }: Sealed): Promise<T> {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, this.#key, data)
    return deserialize(new Uint8Array(plain)) as T
  }

  async get<T>(key: string) {
    const sealed = await this.#db.get("values", key)
    return sealed && this.#open<T>(sealed)
  }
  keys(prefix: string) {
    return this.#db.getAllKeys("values", IDBKeyRange.bound(prefix, `${prefix}\uffff`))
  }

  async write(change: StoreWrite) {
    // Encrypt first: an IndexedDB transaction closes itself while it waits for anything else.
    const [values, messages] = await Promise.all([
      Promise.all(
        Object.entries(change.set ?? {}).map(
          async ([key, value]) => [key, await this.#seal(value)] as const,
        ),
      ),
      Promise.all(
        (change.messages ?? []).map(async (message) => ({
          id: message.id,
          conversationId: message.conversationId,
          order: message.order,
          ...(await this.#seal(message)),
        })),
      ),
    ])
    const tx = this.#db.transaction(["values", "messages"], "readwrite", { durability: "strict" })
    const [valueStore, messageStore] = [tx.objectStore("values"), tx.objectStore("messages")]
    await Promise.all([
      ...values.map(([key, sealed]) => valueStore.put(sealed, key)),
      ...(change.delete ?? []).map((key) => valueStore.delete(key)),
      ...messages.map((message) => messageStore.put(message)),
      ...(change.deleteMessages ?? []).map((id) => messageStore.delete(id)),
      tx.done,
    ])
  }

  async message(id: string) {
    const sealed = await this.#db.get("messages", id)
    return sealed && this.#open<LocalMessage>(sealed)
  }

  async messages(conversationId: string, before: number, limit: number) {
    const range = IDBKeyRange.bound(
      [conversationId, -Infinity],
      [conversationId, before],
      false,
      true,
    )
    const found: Sealed[] = []
    let cursor = await this.#db
      .transaction("messages")
      .store.index("timeline")
      .openCursor(range, "prev")
    while (cursor && found.length < limit) {
      found.push(cursor.value)
      cursor = await cursor.continue()
    }
    return Promise.all(found.map((sealed) => this.#open<LocalMessage>(sealed)))
  }

  async allMessages() {
    const all = await this.#db.getAll("messages")
    return Promise.all(all.map((sealed) => this.#open<LocalMessage>(sealed)))
  }

  async clear() {
    const tx = this.#db.transaction(["values", "messages"], "readwrite")
    await Promise.all([
      tx.objectStore("values").clear(),
      tx.objectStore("messages").clear(),
      tx.done,
    ])
  }
}
