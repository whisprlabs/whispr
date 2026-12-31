import { buildApp } from "./app.ts"
import { loadConfig } from "./config.ts"

const config = loadConfig(process.env)
const { app } = await buildApp(config)
await app.listen({ host: config.HOST, port: config.PORT })
console.log(`whispr is listening on ${config.HOST}:${config.PORT} for ${config.ORIGIN}`)

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    // Anything still open after ten seconds is not going to finish.
    setTimeout(() => process.exit(1), 10_000).unref()
    void app.close().then(() => process.exit(0))
  })
}
