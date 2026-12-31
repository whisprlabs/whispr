/** Loaded when picked, from this server like everything else. */
export const FONTS = {
  mona: ["Mona Sans", '"Mona Sans Variable"', null],
  geist: ["Geist", '"Geist Variable"', () => import("@fontsource-variable/geist/wght.css")],
  nunito: [
    "Nunito, rounder",
    '"Nunito Variable"',
    () => import("@fontsource-variable/nunito/wght.css"),
  ],
  atkinson: [
    "Atkinson Hyperlegible, clearer letters",
    '"Atkinson Hyperlegible Next Variable"',
    () => import("@fontsource-variable/atkinson-hyperlegible-next/wght.css"),
  ],
  dyslexic: [
    "OpenDyslexic",
    '"OpenDyslexic"',
    () =>
      Promise.all([
        import("@fontsource/opendyslexic/400.css"),
        import("@fontsource/opendyslexic/700.css"),
      ]),
  ],
  mono: ["Geist Mono", '"Geist Mono Variable"', null],
  system: ["Your system's font", "system-ui", null],
} as const satisfies Record<string, readonly [string, string, (() => Promise<unknown>) | null]>
export type Font = keyof typeof FONTS

const agent = navigator.userAgent
/**
 * Google's and Twitter's drawings are free to share, so they come with Whispr. Apple's and
 * Microsoft's belong to the system they ship with, and only work there.
 */
export const EMOJI_STYLES = {
  system: ["Same as system", "", true, null],
  apple: ["Apple", '"Apple Color Emoji"', /Mac|iPhone|iPad/.test(agent), null],
  google: [
    "Android (Google)",
    '"Noto Color Emoji"',
    true,
    () => import("@fontsource/noto-color-emoji/400.css"),
  ],
  microsoft: ["Microsoft", '"Segoe UI Emoji"', /Windows/.test(agent), null],
  twitter: ["Twitter (Twemoji)", '"Twemoji"', true, () => import("twemoji-colr-font/twemoji.css")],
} as const satisfies Record<
  string,
  readonly [string, string, boolean, (() => Promise<unknown>) | null]
>
export type EmojiStyle = keyof typeof EMOJI_STYLES

export const ACCENTS = [
  ["#f43f5e", "Rose"],
  ["#fb923c", "Orange"],
  ["#eab308", "Yellow"],
  ["#22c55e", "Green"],
  ["#14b8a6", "Teal"],
  ["#38bdf8", "Sky"],
  ["#a78bfa", "Violet"],
  ["#a1a1aa", "Grey"],
] as const

export const CORNERS = { sharp: 0.3, soft: 1, round: 1.7 }
