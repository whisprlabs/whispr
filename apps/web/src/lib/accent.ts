/** Any colour someone picks has to stay readable, so everything next to it is worked out from it. */
export type Bubbles = "tint" | "solid" | "outline"

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const mix = (from: string, to: string, amount: number) => {
  const target = channels(to)
  return `#${channels(from)
    .map((value, index) =>
      Math.round(value + (target[index]! - value) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`
}
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
export function contrast(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}

const INK = "#09090b"
const PAPER = "#ffffff"
/** The same three surfaces as in styles.css. */
export const SURFACES = {
  dark: ["#09090b", "#18181b", "#27272a"],
  amoled: ["#000000", "#101012", "#202023"],
  light: ["#ffffff", "#f4f4f5", "#e4e4e7"],
}

export function accentColors(accent: string, theme: keyof typeof SURFACES, bubbles: Bubbles) {
  const surfaces = SURFACES[theme]
  const bg = surfaces[0]!
  const away = theme === "light" ? INK : PAPER
  const readable = (color: string, against: string[], least: number) => {
    let amount = 0
    let result = color
    while (amount < 1 && against.some((surface) => contrast(result, surface) < least)) {
      amount += 0.04
      result = mix(color, away, Math.min(1, amount))
    }
    return result
  }
  const inkOn = (color: string) => (contrast(color, INK) >= contrast(color, PAPER) ? INK : PAPER)

  let brand = readable(accent, [bg], 3)
  // Some mid tones suit neither a dark nor a light label.
  while (contrast(brand, inkOn(brand)) < 4.5) brand = mix(brand, away, 0.04)
  const onBrand = inkOn(brand)
  const tint = mix(brand, bg, theme === "light" ? 0.86 : 0.74)
  const own = { tint, solid: brand, outline: bg }[bubbles]
  const solid = bubbles === "solid"
  const ownText = solid ? onBrand : readable(mix(brand, away, 0.92), [own], 7)
  return {
    "--brand": brand,
    "--on-brand": onBrand,
    // Away from the label's colour, so hovering never makes it harder to read.
    "--brand-hover": mix(brand, onBrand === INK ? PAPER : INK, 0.18),
    "--brand-text": readable(accent, surfaces, 4.5),
    "--own": own,
    "--own-text": ownText,
    "--own-muted": solid ? onBrand : readable(mix(brand, away, 0.5), [own], 4.5),
    "--own-line": bubbles === "outline" ? brand : own,
    "--own-accent": solid ? onBrand : readable(brand, [own], 3),
    "--own-on-accent": solid ? brand : inkOn(readable(brand, [own], 3)),
    "--own-shade": inkOn(own) === INK ? "#ffffff66" : "#00000040",
  }
}
