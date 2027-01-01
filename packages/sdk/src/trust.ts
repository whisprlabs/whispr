import type { TrustedDevice } from "@whispr/crypto"
import type { RosterDevice } from "@whispr/protocol"
import type { Store } from "./store.ts"

type KnownDevice = Omit<RosterDevice, "live">
interface TrustData {
  devices: Record<string, { userId: string; key: string }>
  /** People whose safety number was compared, until any of their keys change. */
  verified: Record<string, true>
}

/**
 * Remembers every device key this client has ever accepted. The first key for a person is trusted
 * on sight. After that a new device is reported, and a changed key for a known device is refused.
 */
export class Trust {
  readonly #store: Store
  #data: TrustData = { devices: {}, verified: {} }

  constructor(store: Store) {
    this.#store = store
  }

  async load() {
    this.#data = (await this.#store.get<TrustData>("trust")) ?? { devices: {}, verified: {} }
  }

  key = (deviceId: string) => this.#data.devices[deviceId]?.key
  owner = (deviceId: string) => this.#data.devices[deviceId]?.userId
  verified = (userId: string) => this.#data.verified[userId] === true

  /** Returns the people who gained a device after we already knew at least one. */
  async observe(roster: KnownDevice[]): Promise<string[]> {
    const { devices, verified } = this.#data
    const known = new Set(Object.values(devices).map((device) => device.userId))
    const changed = new Set<string>()
    let dirty = false
    for (const { id, userId, signatureKey } of roster) {
      if (devices[id]) continue
      devices[id] = { userId, key: signatureKey }
      dirty = true
      if (known.has(userId)) {
        changed.add(userId)
        delete verified[userId]
      }
    }
    if (dirty) await this.#save()
    return [...changed]
  }

  /** A roster entry that contradicts a pinned key must never be used. */
  matches = ({ id, userId, signatureKey }: KnownDevice) =>
    this.#data.devices[id]?.key === signatureKey && this.#data.devices[id].userId === userId

  async setVerified(userId: string, value: boolean) {
    if (value) this.#data.verified[userId] = true
    else delete this.#data.verified[userId]
    await this.#save()
  }

  async trustOwn(deviceId: string, userId: string, key: string) {
    this.#data.devices[deviceId] = { userId, key }
    await this.#save()
  }

  describe = (roster: RosterDevice[]): TrustedDevice[] =>
    roster.map(({ id, userId }) => ({ userId, deviceId: id, key: this.key(id) ?? "" }))

  #save = () => this.#store.write({ set: { trust: this.#data } })
}
