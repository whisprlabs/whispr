import { useQuery } from "@tanstack/react-query"
import { Download } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"
import { installerUrl, useApps } from "../lib/apps.ts"
import { fileSize } from "../lib/format.ts"
import { appFor } from "../lib/platform.ts"
import { Button, ErrorNote, Spinner } from "../ui/kit.tsx"
import { linkButton, SOURCE } from "./layout.tsx"

const Page = ({
  title,
  intro,
  children,
}: {
  title: string
  intro: string
  children: ReactNode
}) => (
  <article className="max-w-2xl pt-12 leading-relaxed md:pt-20 [&_a]:underline [&_a]:underline-offset-4 [&_h2]:mt-12 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-semibold [&_li]:my-1.5 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-5">
    <h1 className="text-4xl font-semibold tracking-tight text-balance">{title}</h1>
    <p className="!mt-4 text-lg text-muted">{intro}</p>
    {children}
  </article>
)

const Rows = ({ rows }: { rows: [string, string][] }) => (
  <dl className="my-4 divide-y border-y text-[0.9375rem]">
    {rows.map(([term, detail]) => (
      <div key={term} className="grid gap-1 py-3 sm:grid-cols-[13rem_1fr] sm:gap-6">
        <dt className="font-medium">{term}</dt>
        <dd className="text-muted">{detail}</dd>
      </div>
    ))}
  </dl>
)

const Features = () => (
  <Page
    title="Features"
    intro="Everything in the first list works today. The second list doesn't exist yet."
  >
    <h2>Works today</h2>
    <Rows
      rows={[
        [
          "Private messages",
          "End-to-end encrypted, always. There is no unencrypted mode to switch on by accident.",
        ],
        [
          "Groups",
          "Up to 100 people, with the same encryption, admins, and an option where only admins write.",
        ],
        [
          "Several devices",
          "Up to 10. Each has its own keys, and a new one needs approval from one you already use.",
        ],
        [
          "Mail",
          "For verified accounts. Longer things, with a subject, threads and files, end-to-end encrypted between usernames.",
        ],
        [
          "Normal email, if you want it",
          "If this server is set up for it, a verified account can turn on an address that writes to and hears from any email service. That email isn't end-to-end encrypted, and is marked that way.",
        ],
        ["Files and photos", "Up to 25 MB each, encrypted before upload. Voice messages too."],
        [
          "Replies, reactions, edits",
          "Along with forwarding, pins, mentions and basic formatting.",
        ],
        [
          "Disappearing messages",
          "From 5 minutes to 30 days. It asks each device to delete, and it can't stop a screenshot.",
        ],
        [
          "Safety numbers",
          "Compare them with someone to rule out a person in the middle. You're told when keys change.",
        ],
        [
          "Passkeys and two-step sign-in",
          "Sign in with your fingerprint or face in a browser, or add a code from an authenticator app to your password.",
        ],
        ["Search", "Runs on your device, because the server has nothing it could search."],
        ["Encrypted backups", "A file and a key, both kept by you."],
        [
          "Windows and Android apps",
          "They keep your messages in a file of their own, and take over the ones in your browser.",
        ],
        ["Works offline", "Read and write without a connection. It sends when you're back."],
      ]}
    />
    <h2>Not built yet</h2>
    <ul>
      <li>Voice and video calls</li>
      <li>Public channels, which would not be end-to-end encrypted and would say so</li>
      <li>iPhone, Mac and Linux apps</li>
      <li>Push notifications while the Android app is closed</li>
      <li>Scheduled messages, stickers and GIF search</li>
      <li>Languages other than English</li>
    </ul>
    <p>
      Link previews are missing on purpose. Making one means somebody's server visits the link and
      learns what you're talking about.
    </p>
  </Page>
)

const Security = () => (
  <Page title="Security" intro="How the encryption works, what it protects, and where it stops.">
    <h2>The short version</h2>
    <p>
      Each device creates its own keys and keeps them. Conversations use Messaging Layer Security
      (RFC 9420), a published standard for encrypting groups. The keys change as people send, join
      and leave, so old keys don't open new messages. We didn't invent any cryptography.
    </p>
    <Rows
      rows={[
        ["Messages", "MLS with X25519, Ed25519, AES-128-GCM and SHA-256"],
        [
          "Attachments",
          "AES-256-GCM with a fresh key per file. The key travels inside the encrypted message.",
        ],
        [
          "On your device",
          "In a browser, sealed with a key that scripts can use but can't export. In the Windows app, with a key that Windows protects for your account.",
        ],
        [
          "Mail",
          "AES-256-GCM, with the key sealed to each device using HPKE (RFC 9180) and signed by the sender. Unlike messages, a device keeps the same mail key, so a stolen one can open old mail.",
        ],
        ["Passwords", "Argon2id, on the server"],
      ]}
    />
    <h2>What it's meant to stop</h2>
    <ul>
      <li>Someone who copies the server's database or reads its traffic</li>
      <li>
        A server that tries to add a silent extra device: members see it, and safety numbers change
      </li>
      <li>A device you removed reading what comes next</li>
      <li>Someone who joins a group today reading what was said yesterday</li>
    </ul>
    <h2>Where it stops</h2>
    <ul>
      <li>
        <strong>The web app comes from the server.</strong> Whoever controls the server could send
        you a changed app that leaks messages. This is true of every encrypted web app. Running your
        own server or checking the code narrows it, but doesn't remove it.
      </li>
      <li>
        <strong>A compromised device sees what you see.</strong> So does anyone looking over your
        shoulder.
      </li>
      <li>
        <strong>First contact is trust.</strong> Until you compare safety numbers, you're relying on
        the server to have given you the right keys.
      </li>
      <li>
        <strong>Normal email isn't end-to-end encrypted.</strong> Every service that carries it can
        read it. So can this server: what arrives, until it has encrypted it to your devices, and
        what you send, while it passes it on.
      </li>
      <li>
        <strong>The server sees who talks to whom, and when.</strong> Whispr isn't an anonymity
        network.
      </li>
    </ul>
    <h2>Not reviewed yet</h2>
    <p>
      Neither Whispr nor ts-mls, the library it uses for MLS, has had an independent security
      review. We run the standard's official test vectors in our own tests, which shows the maths
      matches the specification. It doesn't show there are no mistakes around it.
    </p>
    <p>
      The <a href={`${SOURCE}/blob/main/THREAT_MODEL.md`}>threat model</a> has the details. Found
      something? <Link to="/disclosure">Tell us privately</Link>.
    </p>
  </Page>
)

const Privacy = () => (
  <Page
    title="Privacy policy"
    intro="Every kind of data this server keeps, why, and for how long. Whoever runs this server is responsible for it."
  >
    <h2>What's stored</h2>
    <Rows
      rows={[
        [
          "Account",
          "Username, a password hash, and the day you joined. No phone number or birthday, and no email unless you add one.",
        ],
        [
          "Profile",
          "Display name, picture, bio, pronouns and status, if you fill them in. Readable by the server.",
        ],
        [
          "Devices",
          'A name such as "Firefox on Linux", public keys, when it was added, and the last day it was active.',
        ],
        [
          "Ways to sign in",
          "If you use two-step sign-in, the secret it shares with your authenticator app. For each passkey its public key, a name, this site's address and when you added it. Kept until you turn them off or use a recovery code.",
        ],
        [
          "Recovery email",
          "Completely optional, and nothing asks you for one. If you add it, we never store the address itself. We keep a fingerprint of it, made with a secret key that isn't in the database. It can be compared with an address you type in, and can't be turned back into one. Gone when you remove it or delete your account.",
        ],
        ["Connections", "Your contacts, people you've blocked, and who is in which conversation."],
        [
          "Message envelopes",
          "Sender, time, order and encrypted content. Deleted within a couple of hours of every device having it, and after 30 days at most.",
        ],
        [
          "Files",
          "Encrypted, deleted after 30 days. Profile pictures stay until you change them and aren't encrypted.",
        ],
        [
          "Read and delivered marks",
          "How far each person has got in a conversation. Shown to others only if you both allow receipts.",
        ],
        [
          "Mail",
          "Sender, recipients, time and encrypted content. Deleted once every device it was sent to has it.",
        ],
        [
          "Normal email",
          "Only if you turn on an address. This server can read it while it arrives, encrypts it to your devices before storing it, and deletes it once they have it. What you send outside passes through its memory and isn't stored. The address itself is kept for good, so nobody else can get your email. After you delete your account it no longer points to you.",
        ],
        ["Reports", "What the person reporting wrote and chose to include."],
        [
          "Messages from staff",
          "What this server's staff send you from the official account. These aren't end-to-end encrypted, are marked that way, and go after 90 days.",
        ],
      ]}
    />
    <h2>We will not give anyone your recovery email</h2>
    <p>
      <strong>
        Not advertisers, not other companies, not governments, and not law enforcement. Nobody.
      </strong>
    </p>
    <p>
      We also made sure we can't. The address is never stored, so there is none to sell, leak or
      hand over. If a court orders us to give up what we have, that's a fingerprint nobody can read.
    </p>
    <p>Here is where that stops, so you can decide for yourself:</p>
    <ul>
      <li>
        When you type your address in, this server uses it to send you a code and then forgets it.
        If your email service is slow, the server that delivers our mail keeps trying for up to five
        days, and has the address until then.
      </li>
      <li>
        This is about what's kept. Whoever runs a server could change its code to keep addresses
        that are typed in later. This code doesn't, and anyone can read it.
      </li>
      <li>Your email service sees that Whispr sent you a code.</li>
      <li>
        Someone with the fingerprint, the secret key and a guess at your address could check whether
        the guess is right.
      </li>
      <li>
        An address you turn on for Whispr Mail is something else. It contains your username, and
        everyone you write to sees it.
      </li>
    </ul>
    <h2>What isn't</h2>
    <ul>
      <li>
        IP addresses. They're used in memory to slow down abuse, scrambled with a secret that
        changes, and never written down.
      </li>
      <li>A last seen time. Being online is shown live and then forgotten.</li>
      <li>
        Analytics, advertising identifiers or anything from other sites. There are no third-party
        requests.
      </li>
    </ul>
    <p>
      The network this server sits on, such as a hosting company or a proxy in front of it, may keep
      its own connection logs. That's outside what Whispr controls.
    </p>
    <h2>Cookies</h2>
    <p>One, to keep you signed in. It's needed for the app to work, so there's no banner.</p>
    <h2>Your choices</h2>
    <p>
      You can see and change your profile, export your messages, remove devices and delete your
      account in Settings. Deleting is immediate: account, profile, devices, contacts and
      undelivered messages go. Copies other people already received stay with them. The operator's
      own backups, if there are any, take longer to age out.
    </p>
  </Page>
)

const APPS = [
  {
    kind: "windows",
    name: "Windows",
    needs: "Windows 10 or 11",
    install:
      "Open the file and follow the steps. Windows may say it doesn't know the publisher, because the installer isn't signed. Choose More info, then Run anyway.",
    after:
      "Closing the window keeps Whispr in the tray, so messages keep arriving. Quit it from there.",
  },
  {
    kind: "android",
    name: "Android",
    needs: "Android 8 or newer",
    install:
      "Open the file on your phone. Android asks whether your browser may install apps. Allow it, install Whispr, and switch it off again if you like. If the app looks broken or stays blank, update Android System WebView in the Play Store.",
    after:
      "Messages arrive while Whispr is open. It has no push service, so it can't wake up on its own.",
  },
] as const

const Downloads = () => {
  const { data, isPending, isError, refetch } = useApps()
  const offered = APPS.filter(({ kind }) => data?.[kind]).toSorted(
    (a, b) => Number(b.kind === appFor) - Number(a.kind === appFor),
  )
  return (
    <Page
      title="Get Whispr"
      intro="The apps keep your messages in a file of their own, where no browser can clear them."
    >
      {isPending && <Spinner label="Looking for the newest version" />}
      {isError && (
        <ErrorNote retry={() => void refetch()}>Can't reach the list of downloads.</ErrorNote>
      )}
      {data !== undefined && offered.length === 0 && (
        <p>
          This server doesn't offer the apps. You can{" "}
          <a href={`${SOURCE}/blob/main/apps/native/README.md`}>build them yourself</a>, or use
          Whispr in your browser.
        </p>
      )}
      <div className="divide-y [&_h2]:!mt-0">
        {offered.map(({ kind, name, needs, install, after }) => {
          const installer = data![kind]!
          return (
            <section key={kind} className="py-8">
              <h2>{name}</h2>
              <p className="text-muted">
                Version {data!.version}, {fileSize(installer.size)}, for {needs}.
              </p>
              <a
                href={installerUrl(installer)}
                download
                className={`${linkButton[kind === offered[0]?.kind ? "primary" : "secondary"]} mt-2 gap-2 !no-underline`}
              >
                <Download className="size-5" aria-hidden="true" /> Download for {name}
              </a>
              <p>{install}</p>
              <p>{after}</p>
              <details className="text-sm text-muted">
                <summary className="w-fit py-3">Check the file</summary>
                <p className="!mt-0">
                  Its SHA-256 should be{" "}
                  <code className="font-mono text-xs break-all">{installer.sha256}</code>
                </p>
              </details>
            </section>
          )
        })}
      </div>
      {offered.length > 0 && (
        <>
          <h2>Bring your messages along</h2>
          <ol className="list-decimal pl-5">
            <li>Install the app and sign in with your username and password.</li>
            <li>
              In the browser you've been using, open Settings, then Data and storage, and choose
              Move to an app.
            </li>
            <li>Check that both show the same code, then confirm.</li>
          </ol>
          <p>
            Messages, files and settings go across end-to-end encrypted. The server passes them on
            and can't read them. After that, you can sign out of the browser.
          </p>
        </>
      )}
      <h2>In your browser</h2>
      <p>
        <a href="/app/">Open Whispr</a> without installing anything. On an iPhone or iPad, tap
        Share, then Add to Home Screen.
      </p>
      <h2>Your own server</h2>
      <p>
        Whispr is one service, a Postgres database and a folder for files. The{" "}
        <a href={`${SOURCE}/blob/main/DEPLOYMENT.md`}>deployment guide</a> covers it.
      </p>
    </Page>
  )
}

const Docs = () => (
  <Page title="Documentation" intro="It lives next to the code, so it changes when the code does.">
    <ul className="!list-none !pl-0">
      {[
        ["README.md", "Start here", "What Whispr is and how to run it"],
        ["ARCHITECTURE.md", "Architecture", "How the pieces fit together"],
        ["PRIVACY_ARCHITECTURE.md", "Privacy architecture", "Every field stored, and why"],
        ["THREAT_MODEL.md", "Threat model", "Who we defend against, and who we can't"],
        ["docs/api/README.md", "API", "For writing your own client"],
        ["DEPLOYMENT.md", "Deployment", "For running your own server"],
      ].map(([path, title, what]) => (
        <li key={path} className="!my-0 border-t py-4 last:border-b">
          <a href={`${SOURCE}/blob/main/${path}`} className="font-medium">
            {title}
          </a>
          <span className="block text-muted">{what}</span>
        </li>
      ))}
    </ul>
  </Page>
)

const Transparency = () => (
  <Page
    title="Transparency"
    intro="What we can hand over, what we can't, and what we haven't done yet."
  >
    <h2>If someone asks for your data</h2>
    <p>
      The operator of this server can only give out what it has, which is the list on the{" "}
      <Link to="/privacy">privacy page</Link>. That includes who you've talked to. It doesn't
      include what you said, because the server never had the keys.
    </p>
    <h2>Requests so far</h2>
    <p>
      This page doesn't publish a count, because the software can't know it. An operator who
      receives requests should add their own report here.
    </p>
    <h2>Independent reviews</h2>
    <p>
      None yet. If one happens, the full report goes in the source repository, including the bad
      parts.
    </p>
    <h2>Moderation</h2>
    <p>
      Admins see reports, with only the messages the reporter chose to include. They can suspend
      accounts, clear a name, picture or description, give badges, and send a message that is marked
      as not encrypted. Every one of these is logged with a name and a reason. They can't open
      conversations.
    </p>
  </Page>
)

const Guidelines = () => (
  <Page title="Community guidelines" intro="Private doesn't mean anything goes.">
    <h2>Don't</h2>
    <ul>
      <li>
        Share or ask for sexual content involving anyone under 18. This ends in a ban and a report
        to the authorities.
      </li>
      <li>Threaten, stalk or harass people, or share their private information to hurt them.</li>
      <li>Plan or encourage violence.</li>
      <li>Send spam, scams, or malware.</li>
      <li>Pretend to be someone else to deceive people.</li>
      <li>Get around a block by making another account.</li>
    </ul>
    <h2>If it happens to you</h2>
    <p>
      Block them from the conversation's details. They aren't told. You can also report them and
      choose whether to include their recent messages. If you're in danger, contact local emergency
      services first. We can't act as quickly as they can.
    </p>
    <h2>What we do about it</h2>
    <p>
      We can't scan private messages, so we depend on reports. Accounts that break these rules can
      be suspended. An appeals process isn't built yet, so for now contact whoever runs the server
      you use.
    </p>
  </Page>
)

const Terms = () => (
  <Page
    title="Terms"
    intro="Plain terms for using this server. They haven't been reviewed by a lawyer, and whoever runs the server may replace them."
  >
    <ul className="!mt-8">
      <li>You need to be old enough to agree to this where you live, and at least 13.</li>
      <li>
        Follow the <Link to="/guidelines">community guidelines</Link> and the law.
      </li>
      <li>
        What you send is yours. The server only gets permission to pass it on and store it until
        it's delivered.
      </li>
      <li>Keep your password and recovery codes safe. Nobody can recover your messages for you.</li>
      <li>Accounts that break the guidelines can be suspended.</li>
      <li>You can delete your account whenever you like.</li>
      <li>
        The service is provided as it is, without warranty. It's new, it hasn't been independently
        reviewed, and it may go down or lose undelivered messages.
      </li>
    </ul>
    <p>
      The software has its own licence, the <a href={`${SOURCE}/blob/main/LICENSE`}>AGPL 3.0</a>.
    </p>
  </Page>
)

const Disclosure = () => (
  <Page title="Report a vulnerability" intro="Please tell us before you tell everyone.">
    <p className="!mt-6">
      <a
        href={`${SOURCE}/security/advisories/new`}
        className={`${linkButton.primary} !no-underline`}
      >
        Report privately on GitHub
      </a>
    </p>
    <h2>What helps</h2>
    <ul>
      <li>What an attacker could do, and what they'd need first</li>
      <li>Steps or a small script that shows it</li>
      <li>The version or commit you tested</li>
    </ul>
    <h2>Ground rules</h2>
    <ul>
      <li>Use your own accounts and, if you can, your own server.</li>
      <li>Don't read, change or keep other people's data.</li>
      <li>Don't slow the service down for others.</li>
    </ul>
    <p>
      Stick to those and we won't take action against you for looking. There's no paid bounty. This
      is a small project, so a reply may take a few days.
    </p>
  </Page>
)

function Status() {
  const { data, isPending, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: ["status"],
    refetchInterval: 30_000,
    retry: false,
    queryFn: async () => {
      const started = performance.now()
      const ok = await fetch("/readyz", { cache: "no-store" }).then(
        (response) => response.ok,
        () => false,
      )
      return { ok, ms: Math.round(performance.now() - started) }
    },
  })
  return (
    <Page
      title="Status"
      intro="Checked from your browser just now, not from a dashboard somewhere."
    >
      <div
        className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-surface p-5"
        role="status"
      >
        <p className="!my-0">
          {isPending ? (
            "Checking"
          ) : data?.ok ? (
            <>
              <strong className="text-ok">Working.</strong> The server and its database answered in{" "}
              {data.ms} ms.
            </>
          ) : (
            <>
              <strong className="text-danger">Not answering.</strong> Messages you write are kept on
              your device and sent when it's back.
            </>
          )}
        </p>
        <Button onClick={() => void refetch()} busy={isFetching}>
          Check again
        </Button>
      </div>
      {dataUpdatedAt > 0 && (
        <p className="text-sm text-muted">
          Last checked {new Date(dataUpdatedAt).toLocaleTimeString()}.
        </p>
      )}
      <p className="text-muted">There's no history of past incidents here yet.</p>
    </Page>
  )
}

const Missing = () => (
  <Page title="There's nothing here" intro="The address may have a typo, or the page moved.">
    <p>
      <Link to="/">Go to the home page</Link>
    </p>
  </Page>
)

export const PAGES: [path: string, title: string, page: () => ReactNode][] = [
  ["/features", "Features", Features],
  ["/security", "Security", Security],
  ["/privacy", "Privacy policy", Privacy],
  ["/downloads", "Get Whispr", Downloads],
  ["/docs", "Documentation", Docs],
  ["/transparency", "Transparency", Transparency],
  ["/guidelines", "Community guidelines", Guidelines],
  ["/terms", "Terms", Terms],
  ["/disclosure", "Report a vulnerability", Disclosure],
  ["/status", "Status", Status],
  ["*", "Not found", Missing],
]
