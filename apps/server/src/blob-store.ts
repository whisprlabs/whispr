import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, rename, rm } from "node:fs/promises"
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

  constructor(dir: string) {
    this.#dir = dir
  }

  async init() {
    await mkdir(this.#dir, { recursive: true })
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
