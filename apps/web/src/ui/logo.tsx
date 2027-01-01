import { isMail } from "../lib/platform.ts"

/** A "w" as a sound wave, settling into the full stop of the wordmark. */
export function Mark({ className = "size-8", draw }: { className?: string; draw?: boolean }) {
  return (
    <svg viewBox="8 12 52 40" className={className} aria-hidden="true">
      <path
        d="M12 19c0 17 3.6 26 9.4 26S29 35 31 27c2 8 3.8 14 8.4 14S46 36 46 29"
        fill="none"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
        {...(draw && { pathLength: 1, className: "animate-draw" })}
      />
      <circle
        cx="52.5"
        cy="43.5"
        r="4.5"
        fill="var(--brand)"
        className={
          draw
            ? "animate-land [animation-delay:800ms] [animation-fill-mode:backwards] [transform-box:fill-box] [transform-origin:center]"
            : ""
        }
      />
    </svg>
  )
}

export function Wordmark({ className = "text-xl" }: { className?: string }) {
  return (
    <span className={`font-semibold tracking-[-0.045em] ${className}`}>
      whispr<span className="text-brand">.</span>
      {isMail && <span className="ml-[0.25em] font-medium">mail</span>}
    </span>
  )
}
