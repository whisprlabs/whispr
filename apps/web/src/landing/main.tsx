import "../styles.css"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { StrictMode, useEffect, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter, Route, Routes, useLocation } from "react-router"
import { applyPreferences } from "../lib/preferences.ts"
import { Home } from "./home.tsx"
import { Layout } from "./layout.tsx"
import { PAGES } from "./pages.tsx"

function Titled({ title, children }: { title: string; children: ReactNode }) {
  const { pathname } = useLocation()
  useEffect(() => {
    document.title = title
    if (!location.hash) window.scrollTo(0, 0)
  }, [title, pathname])
  return children
}

applyPreferences()
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route
              path="/"
              element={
                <Titled title="Whispr. Your conversations. Your business.">
                  <Home />
                </Titled>
              }
            />
            {PAGES.map(([path, title, Page]) => (
              <Route
                key={path}
                path={path}
                element={
                  <Titled title={`${title}, Whispr`}>
                    <Page />
                  </Titled>
                }
              />
            ))}
          </Routes>
        </Layout>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
