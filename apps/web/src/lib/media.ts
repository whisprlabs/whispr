import type { Attachment } from "@whispr/protocol"
import { limits } from "@whispr/protocol"
import { useEffect, useState } from "react"
import { client, messageOf, toast } from "./client.ts"
import { mediaKind } from "./media-kind.ts"
import { isApp } from "./platform.ts"

export interface Outgoing {
  name: string
  mime: string
  data: Uint8Array
  width?: number
  height?: number
  duration?: number
  voice?: boolean
}

export async function readOutgoing(file: File): Promise<Outgoing> {
  if (file.size > limits.attachmentBytes) throw new Error(`${file.name} is over 25 MB`)
  if (file.size === 0) throw new Error(`${file.name} is empty`)
  const base = {
    name: file.name.slice(-200) || "file",
    mime: (file.type || "application/octet-stream").slice(0, 120),
    data: new Uint8Array(await file.arrayBuffer()),
  }
  if (mediaKind(base.mime) !== "image") return base
  try {
    const bitmap = await createImageBitmap(file)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return { ...base, ...size }
  } catch {
    return base
  }
}

export const toObjectUrl = (data: Uint8Array, mime: string) =>
  URL.createObjectURL(
    new Blob([data as Uint8Array<ArrayBuffer>], {
      type: mediaKind(mime) === "file" ? "application/octet-stream" : mime,
    }),
  )

/** Downloads, decrypts and exposes one attachment. Pass `enabled: false` to wait for a click. */
export function useAttachment(file: Attachment, enabled: boolean) {
  const [state, setState] = useState<{ url?: string; progress: number; error?: string }>({
    progress: 0,
  })
  useEffect(() => {
    if (!enabled) return
    const abort = new AbortController()
    let url: string | undefined
    client
      .openFile(file, {
        signal: abort.signal,
        onProgress: (progress) => setState({ progress }),
      })
      .then((data) => {
        if (abort.signal.aborted) return
        url = toObjectUrl(data, file.mime)
        setState({ url, progress: 1 })
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setState({ progress: 0, error: messageOf(error) })
      })
    return () => {
      abort.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [file, enabled])
  return state
}

export async function saveFile(file: Attachment) {
  const url = toObjectUrl(await client.openFile(file), file.mime)
  await download(url, file.name)
}
export async function download(url: string, given: string) {
  // The sender chose it, and a path in it would point the save dialog somewhere else.
  const name = given.replace(/[\\/:]/g, "_")
  if (isApp) {
    const [{ save }, { writeFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ])
    const path = await save({ defaultPath: name })
    if (path) {
      await writeFile(path, new Uint8Array(await (await fetch(url)).arrayBuffer()))
      toast("Saved")
    }
    return URL.revokeObjectURL(url)
  }
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

async function loadAvatar(id: string): Promise<BlobPart> {
  if (isApp) return (await client.api.download(id)) as Uint8Array<ArrayBuffer>
  // Not through the client, because the admin page shows pictures without one.
  const response = await fetch(`/api/v1/blobs/${id}`)
  if (!response.ok) throw new Error("No picture")
  return response.arrayBuffer()
}
const avatars = new Map<string, Promise<string | null>>()
/** Avatars are ordinary profile pictures, not encrypted, so they are cached by id. */
export function useAvatar(id: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    setUrl(null)
    if (!id) return
    let active = true
    const pending =
      avatars.get(id) ??
      loadAvatar(id)
        .then((data) => URL.createObjectURL(new Blob([data], { type: "image/webp" })))
        .catch(() => {
          avatars.delete(id)
          return null
        })
    avatars.set(id, pending)
    void pending.then((value) => active && setUrl(value))
    return () => {
      active = false
    }
  }, [id])
  return url
}

/** Redrawing the picture crops it and drops location and camera metadata. */
export async function squareAvatar(file: File): Promise<Uint8Array<ArrayBuffer>> {
  const bitmap = await createImageBitmap(file)
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = new OffscreenCanvas(256, 256)
  canvas
    .getContext("2d")!
    .drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      256,
      256,
    )
  bitmap.close()
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 })
  return new Uint8Array(await blob.arrayBuffer())
}
