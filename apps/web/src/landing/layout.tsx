import type { ReactNode } from "react"
import { NavLink, Link, useLocation } from "react-router"
import { Wordmark } from "../ui/logo.tsx"

export const SOURCE = "https://github.com/whisprlabs/whispr"

export const linkButton = {
  primary:
    "inline-flex min-h-12 items-center rounded-lg dot-fill press bg-brand px-6 font-medium text-on-brand",
  secondary:
    "inline-flex min-h-12 items-center rounded-lg border border-muted/40 press px-6 hover:border-muted hover:bg-surface",
}

const NAV = [
  ["/features", "Features"],
  ["/security", "Security"],
  ["/privacy", "Privacy"],
  ["/downloads", "Get it"],
]
const FOOTER = [
  ["/docs", "Documentation"],
  ["/transparency", "Transparency"],
  ["/guidelines", "Community guidelines"],
  ["/terms", "Terms"],
  ["/privacy", "Privacy policy"],
  ["/disclosure", "Report a vulnerability"],
  ["/status", "Status"],
]

export function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5 md:px-8">
      <header className="scroll-line z-20 flex flex-wrap items-center gap-x-6 border-b bg-bg py-3 md:sticky md:top-0">
        <Link to="/" aria-label="Whispr home" className="flex min-h-11 items-center">
          <Wordmark className="text-2xl" />
        </Link>
        <nav
          aria-label="Main"
          className="order-last -mx-2 flex w-full text-sm md:order-none md:mx-0 md:w-auto md:flex-1"
        >
          {NAV.map(([to, label]) => (
            <NavLink
              key={to}
              to={to!}
              className="relative flex min-h-11 items-center px-2 text-muted transition-colors after:absolute after:inset-x-2 after:bottom-2 after:h-0.5 after:origin-left after:scale-x-0 after:bg-brand after:transition-transform after:duration-[420ms] after:ease-(--settle) hover:text-text hover:after:scale-x-100 aria-[current]:text-text aria-[current]:after:scale-x-100 md:px-3 md:after:inset-x-3"
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <a
          href="/app/"
          className="ml-auto flex min-h-11 items-center text-sm font-medium hover:text-brand-text"
        >
          Sign in
        </a>
      </header>
      <main key={pathname} className="flex-1 animate-enter">
        {children}
      </main>
      <footer className="mt-24 border-t py-8 text-sm text-muted">
        <ul className="flex flex-wrap gap-x-6">
          {FOOTER.map(([to, label]) => (
            <li key={label}>
              <Link to={to!} className="flex min-h-11 items-center hover:text-text">
                {label}
              </Link>
            </li>
          ))}
          <li>
            <a href={SOURCE} className="flex min-h-11 items-center hover:text-text">
              Source code
            </a>
          </li>
        </ul>
        <p className="mt-2">Whispr is free software under the AGPL 3.0 licence.</p>
      </footer>
    </div>
  )
}
