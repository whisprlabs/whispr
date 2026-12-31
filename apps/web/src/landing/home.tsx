import { lazy, Suspense } from "react"
import { Link } from "react-router"
import { linkButton, SOURCE } from "./layout.tsx"

const Demo = lazy(() => import("./demo.tsx"))

const Sees = ({ title, items }: { title: string; items: string[] }) => (
  <div>
    <h3 className="mb-3 font-medium">{title}</h3>
    <ul className="divide-y border-y text-[0.9375rem]">
      {items.map((item) => (
        <li key={item} className="py-3">
          {item}
        </li>
      ))}
    </ul>
  </div>
)

export function Home() {
  return (
    <>
      <section className="pt-14 pb-14 md:pt-24">
        <h1 className="max-w-3xl text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.035em] text-balance md:text-6xl">
          Your conversations. Your business.
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
          Whispr is a modern messaging platform built around privacy, security, and meaningful
          communication. No mandatory phone numbers. No advertising trackers. End-to-end encrypted
          private conversations by default.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a href="/app/?new" className={linkButton.primary}>
            Start messaging
          </a>
          <a href="#look" className={linkButton.secondary}>
            Explore Whispr
          </a>
        </div>
      </section>

      <section
        id="look"
        aria-label="A look at Whispr"
        className="min-h-[37rem] md:min-h-[30.5rem] scroll-mt-4"
      >
        <Suspense>
          <Demo />
        </Suspense>
      </section>

      <section className="grid gap-10 pt-28 md:grid-cols-[1fr_2fr]">
        <h2 className="text-3xl font-semibold tracking-tight text-balance">
          What the server does and doesn't know
        </h2>
        <div className="grid gap-10 sm:grid-cols-2">
          <Sees
            title="It can't read"
            items={[
              "Messages, replies, edits and reactions",
              "Photos, files and voice messages",
              "Group names and descriptions",
              "What you search for, save or draft",
            ]}
          />
          <Sees
            title="It has to know"
            items={[
              "Your username and public profile",
              "Who is in a conversation with whom",
              "When a message was sent and roughly how big it is",
              "Which devices you use, by the name they give",
            ]}
          />
          <p className="text-sm text-muted sm:col-span-2">
            The second list isn't empty, and we'd rather say so.{" "}
            <Link to="/privacy" className="underline underline-offset-4 hover:text-text">
              Read every field we store
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="pt-28">
        <h2 className="max-w-xl text-3xl font-semibold tracking-tight text-balance">
          Joining takes a username and a password
        </h2>
        <p className="mt-4 max-w-2xl leading-relaxed text-muted">
          There's no phone number, email or real name to give. You get eight recovery codes instead
          of a reset link. First messages from strangers wait in Requests until you say yes, and
          they can't tell whether you've looked.
        </p>
      </section>

      <section className="mt-28 rounded-xl bg-surface p-6 md:p-10">
        <h2 className="text-xl font-semibold">Before you trust it with anything serious</h2>
        <div className="mt-4 grid gap-6 leading-relaxed text-muted md:grid-cols-2">
          <p>
            Whispr is new. It uses a published standard (Messaging Layer Security) and passes the
            standard's own test vectors, but nobody independent has reviewed it or the library
            underneath. Until that happens, please don't use it where a mistake could put someone in
            danger.
          </p>
          <p>
            Voice and video calls, public channels and desktop apps aren't built yet. The code is
            open, so you can{" "}
            <a href={SOURCE} className="text-text underline underline-offset-4">
              check our claims
            </a>{" "}
            or run your own server.
          </p>
        </div>
      </section>

      <section className="flex flex-wrap items-end justify-between gap-6 pt-28">
        <p className="max-w-md text-3xl font-semibold tracking-tight text-balance">
          Private by design, not by permission.
        </p>
        <a href="/app/?new" className={linkButton.primary}>
          Create your account
        </a>
      </section>
    </>
  )
}
