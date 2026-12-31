import { describe, expect, it } from "vitest"
import { accentColors, contrast, SURFACES, type Bubbles } from "../src/lib/accent.ts"

const picks = ["#f43f5e", "#000000", "#ffffff", "#0000ff", "#ffff00", "#808080", "#7f1d1d"]
for (let hue = 0; hue < 4096; hue += 37)
  picks.push(`#${(hue * 4099).toString(16).padStart(6, "0")}`)

describe("accent colours", () => {
  it("stay readable for any pick, theme and bubble style", () => {
    for (const theme of Object.keys(SURFACES) as (keyof typeof SURFACES)[]) {
      for (const bubbles of ["tint", "solid", "outline"] as Bubbles[]) {
        for (const pick of picks) {
          const c = accentColors(pick, theme, bubbles)
          const where = `${pick} ${theme} ${bubbles}`
          expect(contrast(c["--brand"], SURFACES[theme][0]!), where).toBeGreaterThanOrEqual(3)
          expect(contrast(c["--on-brand"], c["--brand"]), where).toBeGreaterThanOrEqual(4.5)
          expect(contrast(c["--on-brand"], c["--brand-hover"]), where).toBeGreaterThanOrEqual(4.5)
          for (const surface of SURFACES[theme]) {
            expect(contrast(c["--brand-text"], surface), where).toBeGreaterThanOrEqual(4.5)
          }
          expect(contrast(c["--own-text"], c["--own"]), where).toBeGreaterThanOrEqual(4.5)
          expect(contrast(c["--own-muted"], c["--own"]), where).toBeGreaterThanOrEqual(4.5)
          expect(contrast(c["--own-accent"], c["--own"]), where).toBeGreaterThanOrEqual(3)
          expect(contrast(c["--own-on-accent"], c["--own-accent"]), where).toBeGreaterThanOrEqual(3)
        }
      }
    }
  })
  it("keep Whispr's own rose exactly as it is", () => {
    for (const theme of ["dark", "light", "amoled"] as const) {
      expect(accentColors("#f43f5e", theme, "tint")["--brand"]).toBe("#f43f5e")
    }
  })
})
