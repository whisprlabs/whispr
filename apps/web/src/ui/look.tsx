import type { Bubbles } from "../lib/accent.ts"
import {
  ACCENTS,
  EMOJI_STYLES,
  FONTS,
  type CORNERS,
  type EmojiStyle,
  type Font,
} from "../lib/look.ts"
import { restyle, usePreferences, type Preferences } from "../lib/preferences.ts"
import { Select } from "./kit.tsx"

export function ThemeSelect() {
  const theme = usePreferences((state) => state.theme)
  return (
    <Select
      label="Theme"
      options={[
        ["dark", "Dark"],
        ["amoled", "Black (AMOLED)"],
        ["light", "Light"],
        ["system", "Same as system"],
      ]}
      value={theme}
      onChange={({ target }) => restyle({ theme: target.value as Preferences["theme"] }, target)}
    />
  )
}

export function AccentPicker() {
  const accent = usePreferences((state) => state.accent)
  const set = usePreferences((state) => state.set)
  const own = !ACCENTS.some(([color]) => color === accent)
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <p className="text-sm">Accent</p>
      <div
        role="group"
        aria-label="Accent"
        className="grid grid-cols-5 gap-x-3 sm:-mr-1.5 sm:flex sm:gap-0"
      >
        {ACCENTS.map(([color, name]) => (
          <button
            key={color}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={accent === color}
            onClick={(event) => restyle({ accent: color }, event.currentTarget)}
            className="group press grid size-11 place-items-center rounded-full md:size-9"
          >
            <Swatch color={color} on={accent === color} />
          </button>
        ))}
        <label
          title="Pick your own"
          className="group relative grid size-11 place-items-center rounded-full focus-within:outline-2 focus-within:outline-brand md:size-9"
        >
          <span className="sr-only">Pick your own accent</span>
          <Swatch
            color={own ? accent : "conic-gradient(red, yellow, lime, aqua, blue, magenta, red)"}
            on={own}
          />
          <input
            type="color"
            value={accent}
            onChange={(event) => set({ accent: event.target.value })}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
      </div>
    </div>
  )
}

const Swatch = ({ color, on }: { color: string; on: boolean }) => (
  <span
    className={`grid place-items-center rounded-full border-2 p-0.5 transition-[scale,border-color] duration-[420ms] ease-(--spring) group-hover:scale-115 ${on ? "scale-110 border-text" : "border-transparent"}`}
  >
    <span className="size-5 rounded-full" style={{ background: color }} />
  </span>
)

export function StyleSelects() {
  const { font, emoji, bubbles, corners, set } = usePreferences()
  return (
    <>
      <Select
        label="Font"
        options={Object.entries(FONTS).map(([id, [name]]) => [id, name])}
        value={font}
        onChange={(event) => set({ font: event.target.value as Font })}
      />
      <Select
        label="Emoji"
        hint="Only changes how you see them. Apple's and Microsoft's drawings can't be copied, so they only work on their own systems."
        options={Object.entries(EMOJI_STYLES).map(([id, [name, , works]]) => [
          id,
          works ? name : `${name}, not on this device`,
          !works,
        ])}
        value={emoji}
        onChange={(event) => set({ emoji: event.target.value as EmojiStyle })}
      />
      <Select
        label="Your bubbles"
        options={[
          ["tint", "Tinted"],
          ["solid", "Solid"],
          ["outline", "Outlined"],
        ]}
        value={bubbles}
        onChange={(event) => set({ bubbles: event.target.value as Bubbles })}
      />
      <Select
        label="Corners"
        options={[
          ["sharp", "Sharp"],
          ["soft", "Soft"],
          ["round", "Round"],
        ]}
        value={corners}
        onChange={(event) => set({ corners: event.target.value as keyof typeof CORNERS })}
      />
    </>
  )
}
