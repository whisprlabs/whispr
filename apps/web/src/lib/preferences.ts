import { create } from "zustand"
import { persist } from "zustand/middleware"

export interface Preferences {
  theme: "system" | "dark" | "light" | "amoled"
  density: "comfortable" | "compact"
  fontScale: number
  reducedMotion: boolean
  enterSends: boolean
  notifications: boolean
  notificationPreview: boolean
  listWidth: number
}

/** Stored on this device only. None of this is anyone else's business. */
export const usePreferences = create<
  Preferences & { set: (change: Partial<Preferences>) => void }
>()(
  persist(
    (set) => ({
      theme: "dark",
      density: "comfortable",
      fontScale: 1,
      reducedMotion: false,
      enterSends: true,
      notifications: false,
      notificationPreview: false,
      listWidth: 320,
      set,
    }),
    { name: "whispr-preferences" },
  ),
)

const systemDark = matchMedia("(prefers-color-scheme: dark)")
export function applyPreferences() {
  const { theme, fontScale, reducedMotion } = usePreferences.getState()
  const root = document.documentElement
  root.dataset.theme = theme === "system" ? (systemDark.matches ? "dark" : "light") : theme
  root.dataset.motion = reducedMotion ? "reduced" : "full"
  root.style.setProperty("--font-scale", String(fontScale))
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg"))
}
usePreferences.subscribe(applyPreferences)
systemDark.addEventListener("change", applyPreferences)
