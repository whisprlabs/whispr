import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react"
import { calm } from "../lib/preferences.ts"

const ON = '[aria-current="page"], [aria-pressed="true"], [data-on="true"]'

/** A highlight that slides to whichever child is current, instead of blinking from one to another. */
export function Glide({
  className = "",
  highlight = "rounded-md bg-raised",
  children,
  ...props
}: ComponentProps<"div"> & { highlight?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLSpanElement>(null)
  const place = () => {
    const style = mark.current!.style
    const target = box.current!.querySelector<HTMLElement>(ON)
    if (!target) return void (style.opacity = "0")
    // It appears in place the first time, and only travels after that.
    style.transitionProperty = style.opacity === "1" ? "translate, width, height" : "none"
    style.translate = `${target.offsetLeft}px ${target.offsetTop}px`
    style.width = `${target.offsetWidth}px`
    style.height = `${target.offsetHeight}px`
    style.opacity = "1"
  }
  useLayoutEffect(place)
  // Not useEffect: that one lets go too late, when the elements are already gone.
  useLayoutEffect(() => {
    const sizes = new ResizeObserver(place)
    sizes.observe(box.current!)
    return () => sizes.disconnect()
  }, [])
  return (
    <div ref={box} className={`relative isolate ${className}`} {...props}>
      <span
        ref={mark}
        aria-hidden="true"
        className={`pointer-events-none absolute top-0 left-0 -z-10 opacity-0 duration-[420ms] ease-(--settle) ${highlight}`}
      />
      {children}
    </div>
  )
}

/** Rows that change place travel there. Each child needs a data-row that stays the same. */
export function useTravel<T extends HTMLElement>(order: string) {
  const list = useRef<T>(null)
  const before = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const now = new Map<string, number>()
    for (const row of list.current?.children ?? []) {
      const { dataset, offsetTop } = row as HTMLElement
      now.set(dataset.row!, offsetTop)
      const was = before.current.get(dataset.row!)
      if (was !== undefined && was !== offsetTop && !calm()) {
        row.animate([{ transform: `translateY(${was - offsetTop}px)` }, { transform: "none" }], {
          duration: 460,
          easing: "cubic-bezier(0.2, 0.9, 0.2, 1)",
        })
      }
    }
    before.current = now
  }, [order])
  return list
}

/** True once it has been scrolled into view, for things that happen a single time. */
export function useSeen<T extends Element>(threshold = 0.4) {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        setSeen(true)
        watcher.disconnect()
      },
      { threshold },
    )
    watcher.observe(ref.current!)
    return () => watcher.disconnect()
  }, [threshold])
  return [ref, seen] as const
}

/** A headline that starts as a whisper and gets louder, letter by letter. */
export function Louder({ lines }: { lines: string[] }) {
  let index = 0
  return (
    <>
      <span className="sr-only">{lines.join(" ")}</span>
      {lines.map((line) => (
        <span key={line} aria-hidden="true" className="block whitespace-nowrap">
          {[...line].map((letter, at) => {
            const last = at === line.length - 1 && line === lines.at(-1)
            return (
              <span
                key={at}
                className={last ? "inline-block animate-louder text-brand" : "animate-louder"}
                style={{ "--i": index++ } as React.CSSProperties}
              >
                {letter}
              </span>
            )
          })}
        </span>
      ))}
    </>
  )
}

const POINTS = 90
const WIDTH = 1000
const MIDDLE = 60
/** At rest: a sound that fades out, left to right, as in the logo. */
const REST = Array.from({ length: POINTS }, (_, i) => {
  const along = i / (POINTS - 1)
  return Math.sin(along * Math.PI * 9) * 34 * (1 - along) ** 1.6
})
const drawn = (heights: ArrayLike<number>) => {
  let path = ""
  for (let i = 0; i < POINTS; i++) {
    path += `${i ? "L" : "M"}${((i / (POINTS - 1)) * WIDTH).toFixed(1)} ${(MIDDLE + REST[i]! + heights[i]!).toFixed(1)}`
  }
  return path
}
const STILL = drawn(new Float32Array(POINTS))

/**
 * The logo's sound wave as a real string: it is plucked once, answers the pointer, and stops
 * computing as soon as it has come to rest on the full stop.
 */
export function Voice({ className = "" }: { className?: string }) {
  const svg = useRef<SVGSVGElement>(null)
  const line = useRef<SVGPathElement>(null)
  const stop = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (calm()) return
    const height = new Float32Array(POINTS)
    const speed = new Float32Array(POINTS)
    let frame = 0
    const step = () => {
      let energy = 0
      for (let round = 0; round < 3; round++) {
        for (let i = 1; i < POINTS; i++) {
          // The right end is loose, so the full stop rides on it.
          const right = height[i + 1] ?? height[i]!
          const pull = (height[i - 1]! + right - 2 * height[i]!) * 0.22 - height[i]! * 0.0016
          speed[i] = (speed[i]! + pull) * 0.988
        }
        for (let i = 1; i < POINTS; i++) {
          height[i]! += speed[i]!
          energy += Math.abs(speed[i]!) + Math.abs(height[i]!) * 0.02
        }
      }
      const resting = energy < 0.6
      if (resting) height.fill(0)
      line.current?.setAttribute("d", drawn(height))
      const scale = (svg.current?.clientHeight ?? 0) / 120
      if (stop.current) stop.current.style.translate = `0 ${height[POINTS - 1]! * scale}px`
      frame = resting ? 0 : requestAnimationFrame(step)
    }
    const pluck = (at: number, force: number) => {
      for (let i = 1; i < POINTS; i++) speed[i]! += force * Math.exp(-(((i - at) / 3.5) ** 2))
      frame ||= requestAnimationFrame(step)
    }
    const box = svg.current!.parentElement!
    let lastY = 0
    const move = (event: PointerEvent) => {
      const { left, width } = box.getBoundingClientRect()
      const force = Math.max(-5, Math.min(5, (event.clientY - lastY) * 0.35))
      lastY = event.clientY
      pluck(((event.clientX - left) / width) * POINTS, force)
    }
    const enter = (event: PointerEvent) => (lastY = event.clientY)
    box.addEventListener("pointerenter", enter)
    box.addEventListener("pointermove", move)
    const first = setTimeout(() => pluck(9, -11), 250)
    return () => {
      clearTimeout(first)
      cancelAnimationFrame(frame)
      box.removeEventListener("pointerenter", enter)
      box.removeEventListener("pointermove", move)
    }
  }, [])
  return (
    <div className={`relative ${className}`} aria-hidden="true">
      <svg
        ref={svg}
        viewBox={`0 0 ${WIDTH} 120`}
        preserveAspectRatio="none"
        className="block size-full overflow-visible"
      >
        <path
          ref={line}
          d={STILL}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span
        ref={stop}
        className="absolute top-1/2 right-0 -mt-1.5 -mr-3 size-3 rounded-full bg-brand"
      />
    </div>
  )
}

/** Moves for as long as somebody is really typing or recording. */
export const Speaking = ({ className = "h-3" }: { className?: string }) => (
  <span className={`inline-flex shrink-0 items-center gap-0.5 ${className}`} aria-hidden="true">
    {[0, 1, 2, 3].map((bar) => (
      <span
        key={bar}
        className="h-full w-0.5 scale-y-[0.3] rounded-full bg-current"
        style={{ animation: `speak 760ms ${bar * 120}ms ease-in-out infinite` }}
      />
    ))}
  </span>
)
