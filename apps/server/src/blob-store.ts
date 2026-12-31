import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, rename, rm, statfs } from "node:fs/promises"
import { join } from "node:path"
import { Transform, type Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { HttpError } from "./errors.ts"

/**
 * shortcut: files live on one disk. Swap this class for an S3 client before running API nodes on
 * more than one machine.
 */
export class BlobStore {
  readonly #dir: string
  readonly #minFreeBytes: number

  constructor(dir: string, minFreeBytes: number) {
    this.#dir = dir
    this.#minFreeBytes = minFreeBytes
  }

  async init() {
    await mkdir(this.#dir, { recursive: true })
  }

  /**
   * Call before storing anything a person can send a lot of. The client keeps it and tries again.
   *
   * shortcut: assumes Postgres shares this disk, as in our Compose file. Watch its disk separately
   * if it lives elsewhere.
   */
  async requireSpace() {
    const { bavail, bsize } = await statfs(this.#dir)
    if (bavail * bsize < this.#minFreeBytes) {
      throw new HttpError(503, "storage_full", "This server is nearly out of space")
    }
  }

  /** `id` is always a UUID generated here, never a name from a client. */
  #path = (id: string) => join(this.#dir, id)

  async write(id: string, body: Readable, maxBytes: number): Promise<number> {
    let size = 0
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length
        if (size > maxBytes) done(new HttpError(413, "too_large", "That file is too large"))
        else done(null, chunk)
      },
    })
    const partial = `${this.#path(id)}.partial`
    try {
      await pipeline(body, meter, createWriteStream(partial, { flags: "wx" }))
      await rename(partial, this.#path(id))
    } catch (error) {
      await rm(partial, { force: true })
      throw error
    }
    return size
  }

  read = (id: string) => createReadStream(this.#path(id))
  remove = (id: string) => rm(this.#path(id), { force: true })
}
