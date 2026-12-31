import { create } from "zustand"
import { persist } from "zustand/middleware"
import { accentColors, type Bubbles } from "./accent.ts"
import { CORNERS, EMOJI_STYLES, FONTS, type EmojiStyle, type Font } from "./look.ts"

export interface Preferences {
  theme: "system" | "dark" | "light" | "amoled"
  accent: string
  font: Font
  emoji: EmojiStyle
  bubbles: Bubbles
  corners: keyof typeof CORNERS
  density: "comfortable" | "compact"
  fontScale: number
  reducedMotion: boolean
  enterSends: boolean
  notifications: boolean
  notificationPreview: boolean
  listWidth: number
  /** Suggest the installed app, until somebody says no. */
  suggestApp: boolean
}

/** Stored on this device only. None of this is anyone else's business. */
export const usePreferences = create<
  Preferences & { set: (change: Partial<Preferences>) => void }
>()(
  persist(
    (set) => ({
      theme: "dark",
      accent: "#f43f5e",
      font: "mona",
      emoji: "system",
      bubbles: "tint",
      corners: "soft",
      density: "comfortable",
      fontScale: 1,
      reducedMotion: false,
      enterSends: true,
      notifications: false,
      notificationPreview: false,
      listWidth: 320,
      suggestApp: true,
      set,
    }),
    { name: "whispr-preferences" },
  ),
)

const systemDark = matchMedia("(prefers-color-scheme: dark)")
const systemCalm = matchMedia("(prefers-reduced-motion: reduce)")
/** For motion started from code. Styles look at the same two settings themselves. */
export const calm = () => systemCalm.matches || usePreferences.getState().reducedMotion

export function applyPreferences() {
  const { theme, fontScale, reducedMotion, accent, font, emoji, bubbles, corners } =
    usePreferences.getState()
  const root = document.documentElement
  const shown = theme === "system" ? (systemDark.matches ? "dark" : "light") : theme
  root.dataset.theme = shown
  root.dataset.motion = reducedMotion ? "reduced" : "full"
  const [, family, loadFont] = FONTS[font]
  const [, drawings, , loadEmoji] = EMOJI_STYLES[emoji]
  void loadFont?.()
  void loadEmoji?.()
  const look = {
    ...accentColors(accent, shown, bubbles),
    "--font-scale": String(fontScale),
    "--corner": String(CORNERS[corners]),
    "--font-ui": family,
    "--font-emoji": drawings || "system-ui",
  }
  for (const [name, value] of Object.entries(look)) root.style.setProperty(name, value)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg"))
}
usePreferences.subscribe(applyPreferences)
systemDark.addEventListener("change", applyPreferences)

/** A new look spreads out from the control that was used. */
export function restyle(change: Partial<Preferences>, from: Element) {
  const apply = () => usePreferences.getState().set(change)
  if (calm() || !("startViewTransition" in document)) return apply()
  const root = document.documentElement
  const box = from.getBoundingClientRect()
  root.style.setProperty("--from-x", `${box.left + box.width / 2}px`)
  root.style.setProperty("--from-y", `${box.top + box.height / 2}px`)
  // A second change made meanwhile skips the first one's motion, which rejects "ready".
  document.startViewTransition(apply).ready.catch(() => undefined)
}
