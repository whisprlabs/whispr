import "../styles.css"
import { QueryClientProvider } from "@tanstack/react-query"
import { StrictMode, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router"
import { boot, queries, useApp } from "../lib/client.ts"
import { isMail } from "../lib/platform.ts"
import { applyPreferences } from "../lib/preferences.ts"
import { Button, Spinner } from "../ui/kit.tsx"
import { Wordmark } from "../ui/logo.tsx"
import { Toasts } from "../ui/toasts.tsx"
import { AuthScreen, DeviceGate, RecoveryCodes } from "./auth.tsx"
import { Shell } from "./shell.tsx"

const Notice = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-start justify-center gap-4 p-6">
    <Wordmark />
    <h1 className="text-lg font-semibold">{title}</h1>
    {children}
  </main>
)

function Root() {
  const { phase, me, recoveryCodes } = useApp()
  if (phase === "loading") {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner label={isMail ? "Opening Whispr Mail" : "Opening Whispr"} />
      </main>
    )
  }
  if (phase === "elsewhere") {
    return (
      <Notice title="Whispr is open in another tab">
        <p className="text-sm text-muted">
          Your encryption keys change with every message, so only one tab can use them at a time.
        </p>
        <Button variant="primary" onClick={() => boot(true)}>
          Use Whispr here
        </Button>
      </Notice>
    )
  }
  if (phase === "unsupported") {
    return (
      <Notice title="This browser can't run Whispr safely">
        <p className="text-sm text-muted">
          Whispr needs an up to date browser, a secure (https) address and permission to store data.
          Private windows often block storage.
        </p>
      </Notice>
    )
  }
  if (phase === "signed-out" || !me) return <AuthScreen />
  if (recoveryCodes) return <RecoveryCodes codes={recoveryCodes} />
  return me.deviceApproved ? <Shell me={me} /> : <DeviceGate />
}

applyPreferences()
boot()
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <BrowserRouter basename={isMail ? "/" : "/app"}>
        <Root />
      </BrowserRouter>
    </QueryClientProvider>
    <Toasts />
  </StrictMode>,
)
