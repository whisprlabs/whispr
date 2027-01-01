import { copyFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import manifest from "./package.json" with { type: "json" }

const PAGES = ["./index.html", "./app/index.html", "./admin/index.html", "./mail/index.html"]
const page = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** In development, /app/anything is served by app/index.html, as the server does in production. */
const nestedApps: Plugin = {
  name: "whispr-nested-apps",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      const path = request.url?.split("?")[0] ?? ""
      const app = /^\/(app|admin)(\/[^.@]*)?$/.exec(path)?.[1]
      if (app) request.url = `/${app}/index.html`
      // The address that shows only mail, where no path belongs to anything else.
      else if (
        request.headers.host?.startsWith("mail.") &&
        /^\/((mail|settings)(\/[^.@]*)?)?$/.test(path)
      ) {
        request.url = "/mail/index.html"
      }
      next()
    })
  },
}

/** The installed apps contain only Whispr itself, and fall back to it for any address. */
const appPage: Plugin = {
  name: "whispr-app-page",
  writeBundle({ dir }) {
    copyFileSync(`${dir}/app/index.html`, `${dir}/index.html`)
  },
}

export default defineConfig(({ mode }) => ({
  plugins: [nestedApps, react(), tailwindcss(), mode === "app" && appPage],
  server: {
    port: 4601,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:4600", ws: true },
      "/readyz": "http://127.0.0.1:4600",
    },
  },
  define: { __APP_VERSION__: JSON.stringify(manifest.version) },
  build: {
    outDir: mode === "app" ? "dist-app" : "dist",
    // Inline data URIs are blocked by the content security policy for fonts and scripts.
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: (mode === "app" ? ["./app/index.html"] : PAGES).map(page),
    },
  },
}))
