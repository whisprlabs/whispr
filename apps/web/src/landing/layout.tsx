import type { ReactNode } from "react"
import { NavLink, Link } from "react-router"
import { Wordmark } from "../ui/logo.tsx"

export const SOURCE = "https://github.com/whisprlabs/whispr"

export const linkButton = {
  primary:
    "inline-flex min-h-12 items-center rounded-lg bg-brand px-6 font-medium text-[#09090b] transition-colors hover:bg-[#e11d48] hover:text-white",
  secondary:
    "inline-flex min-h-12 items-center rounded-lg border border-muted/40 px-6 transition-colors hover:border-muted hover:bg-surface",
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
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5 md:px-8">
      <header className="flex flex-wrap items-center gap-x-6 py-3">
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
              className="flex min-h-11 items-center px-2 text-muted hover:text-text aria-[current]:text-text md:px-3"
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
      <main className="flex-1">{children}</main>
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
