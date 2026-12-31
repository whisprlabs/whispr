import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import manifest from "./package.json" with { type: "json" }

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** In development, /app/anything is served by app/index.html, as the server does in production. */
const nestedApps: Plugin = {
  name: "whispr-nested-apps",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      const path = request.url?.split("?")[0] ?? ""
      const app = /^\/(app|admin)(\/[^.@]*)?$/.exec(path)?.[1]
      if (app) request.url = `/${app}/index.html`
      next()
    })
  },
}

export default defineConfig({
  plugins: [nestedApps, react(), tailwindcss()],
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
    // Inline data URIs are blocked by the content security policy for fonts and scripts.
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: [page("./index.html"), page("./app/index.html"), page("./admin/index.html")],
    },
  },
})
