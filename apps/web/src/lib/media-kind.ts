/** Types that are safe to draw. SVG and HTML are missing on purpose: both can run scripts. */
const IMAGES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"])
const VIDEOS = new Set(["video/mp4", "video/webm"])
const AUDIO = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav"])

export type MediaKind = "image" | "video" | "audio" | "file"
export function mediaKind(mime: string): MediaKind {
  const type = mime.split(";")[0]!.toLowerCase()
  if (IMAGES.has(type)) return "image"
  if (VIDEOS.has(type)) return "video"
  return AUDIO.has(type) ? "audio" : "file"
}
