import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Writable } from "node:stream"
import cookie from "@fastify/cookie"
import helmet from "@fastify/helmet"
import serveStatic from "@fastify/static"
import websocket from "@fastify/websocket"
import { connect, migrateDatabase } from "@whispr/database"
import { APP_ORIGIN, SESSION_HEADER, type ApiErrorBody } from "@whispr/protocol"
import { sql } from "drizzle-orm"
import Fastify, {
  LogController,
  type FastifyError,
  type FastifyReply,
  type FastifyRequest,
} from "fastify"
import { ZodError } from "zod"
import { authenticate, fromApp } from "./auth.ts"
import { BlobStore } from "./blob-store.ts"
import type { Config } from "./config.ts"
import type { Context } from "./context.ts"
import { HttpError, notFound } from "./errors.ts"
import { Gateway } from "./gateway.ts"
import { accountRoutes } from "./routes/account.ts"
import { adminRoutes } from "./routes/admin.ts"
import { blobRoutes } from "./routes/blobs.ts"
import { conversationRoutes } from "./routes/conversations.ts"
import { mailRoutes, outsideMail } from "./routes/mail.ts"
import { messageRoutes } from "./routes/messages.ts"
import { peopleRoutes } from "./routes/people.ts"
import { RateLimiter, memoryState, redisState } from "./shared-state.ts"
import { startWorker } from "./worker.ts"

export async function buildApp(config: Config, logStream?: Writable) {
  const { db, pool } = connect(config.DATABASE_URL)
  await migrateDatabase(db)
  const state = config.REDIS_URL ? redisState(config.REDIS_URL) : memoryState()
  const blobs = new BlobStore(config.BLOB_DIR, config.MIN_FREE_DISK_MB * 1024 ** 2)
  await blobs.init()
  const ctx: Context = {
    config,
    db,
    state,
    blobs,
    limiter: new RateLimiter(config.RATE_LIMIT_SCALE),
    startedAt: Date.now(),
    connections: () => gateway.size,
  }
  const gateway = new Gateway(ctx)

  const app = Fastify({
    // Fastify's own request log includes addresses and full URLs. Ours, below, does not.
    logger: { level: config.LOG_LEVEL, base: null, ...(logStream && { stream: logStream }) },
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 3_000_000,
    forceCloseConnections: true,
  })
  app.decorateRequest("auth", null)
  await app.register(cookie)
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        // Radix positions popovers with inline styles.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "blob:", "data:"],
        mediaSrc: ["blob:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    strictTransportSecurity: config.ORIGIN.startsWith("https:")
      ? { maxAge: 31_536_000, includeSubDomains: false }
      : false,
    referrerPolicy: { policy: "no-referrer" },
  })
  app.addHook("onSend", async (_request, reply) => {
    void reply.header("permissions-policy", "camera=(), geolocation=(), microphone=(self)")
  })
  app.addHook("onRequest", async (request, reply) => {
    // The apps look here for a newer version, and have to be able to read a "no" too.
    if (request.url.startsWith("/files/")) {
      void reply.header("access-control-allow-origin", APP_ORIGIN)
    }
  })
  await app.register(websocket, { options: { maxPayload: 4096 } })

  app.addHook("onResponse", async (request, reply) => {
    if (reply.statusCode < 500 && request.routeOptions.url?.startsWith("/api") !== true) return
    request.log.info({
      method: request.method,
      route: request.routeOptions.url,
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    })
  })
  app.setErrorHandler((error: FastifyError | HttpError | ZodError, request, reply) => {
    const send = (status: number, code: string, message: string) =>
      reply.status(status).send({ error: { code, message } } satisfies ApiErrorBody)
    if (error instanceof HttpError) return send(error.status, error.code, error.message)
    if (error instanceof ZodError) {
      const [issue] = error.issues
      const where = issue?.path.join(".")
      return send(400, "bad_request", `${where ? `${where}: ` : ""}${issue?.message ?? "Invalid"}`)
    }
    const status = "statusCode" in error ? (error.statusCode ?? 500) : 500
    if (status < 500)
      return send(status, status === 413 ? "too_large" : "bad_request", "Bad request")
    // Query errors carry their parameters in the message, so only the frames are logged.
    const frames = error.stack?.split("\n").filter((line) => /^\s+at /.test(line))
    const cause = (error.cause as { code?: string } | undefined)?.code
    request.log.error({ route: request.routeOptions.url, name: error.name, cause, frames })
    return send(500, "internal", "Something broke on our side")
  })

  app.get("/healthz", () => ({ ok: true }))
  app.get("/readyz", async () => {
    await Promise.all([db.execute(sql`select 1`), state.ping()])
    return { ok: true }
  })

  await app.register(
    async (api) => {
      api.addHook("onRequest", async (request, reply) => {
        if (fromApp(request)) {
          void reply
            .header("access-control-allow-origin", APP_ORIGIN)
            .header("access-control-expose-headers", SESSION_HEADER)
          if (request.method === "OPTIONS") {
            return reply
              .header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE")
              .header("access-control-allow-headers", "authorization, content-type")
              .header("access-control-max-age", "7200")
              .status(204)
              .send()
          }
        }
        const upgrade = request.headers.upgrade !== undefined
        if (request.method !== "GET" || upgrade) {
          const from = request.headers.origin
          const { ORIGIN, OLD_ORIGIN, MAIL_ORIGIN } = config
          const ours = from && [ORIGIN, OLD_ORIGIN, MAIL_ORIGIN].includes(from)
          if (!ours && !fromApp(request)) {
            throw new HttpError(403, "forbidden", "Request came from another site")
          }
        }
        request.auth = await authenticate(ctx, request)
      })
      api.addHook("onSend", async (_request, reply) => {
        void reply.header("vary", "origin")
        if (!reply.hasHeader("cache-control")) void reply.header("cache-control", "no-store")
      })
      if (config.ROLES.includes("api")) {
        accountRoutes(api, ctx)
        peopleRoutes(api, ctx)
        conversationRoutes(api, ctx)
        messageRoutes(api, ctx)
        blobRoutes(api, ctx)
        adminRoutes(api, ctx)
        mailRoutes(api, ctx)
      }
      if (config.ROLES.includes("gateway")) gateway.register(api)
      api.setNotFoundHandler(() => {
        throw notFound()
      })
    },
    { prefix: "/api/v1" },
  )

  if (config.ROLES.includes("api")) await app.register((scope) => outsideMail(scope, ctx))

  if (config.WEB_DIR && existsSync(config.WEB_DIR)) {
    const home = readFileSync(join(config.WEB_DIR, "index.html"), "utf8").replace(
      'content="/preview.png"',
      `content="${config.ORIGIN}/preview.png"`,
    )
    const sendHome = (reply: FastifyReply) =>
      reply.type("text/html; charset=utf-8").header("cache-control", "no-cache").send(home)
    const mailHost = config.MAIL_ORIGIN && new URL(config.MAIL_ORIGIN).host
    const onlyMail = ({ headers }: FastifyRequest) => !!mailHost && headers.host === mailHost
    app.addHook("onRequest", async (request, reply) => {
      if (request.method !== "GET") return
      // Each address keeps to its own pages, and sends people to the other one for the rest.
      const [, page] = /^\/(app|admin|mail)(?:[/?]|$)/.exec(request.url) ?? []
      if (onlyMail(request)) {
        if (page && page !== "mail") return reply.redirect(config.ORIGIN + request.url)
      } else if (page === "mail") {
        return reply.redirect(config.MAIL_ORIGIN ?? "/app/mail")
      }
    })
    for (const path of ["/", "/index.html"]) {
      app.get(path, (request, reply) =>
        onlyMail(request) ? reply.sendFile("mail/index.html") : sendHome(reply),
      )
    }
    await app.register(serveStatic, {
      root: config.WEB_DIR,
      cacheControl: false,
      setHeaders: (reply, path) => {
        const hashed = /[\\/]assets[\\/]/.test(path)
        void reply.header(
          "cache-control",
          hashed ? "public, max-age=31536000, immutable" : "no-cache",
        )
      },
    })
    app.setNotFoundHandler((request, reply) => {
      const path = request.url.split("?")[0]!
      if (request.method !== "GET" || /\.\w+$/.test(path)) throw notFound()
      if (onlyMail(request)) {
        return /^\/(mail|settings)(\/|$)/.test(path)
          ? reply.sendFile("mail/index.html")
          : reply.redirect(config.ORIGIN + request.url)
      }
      // Each single-page app owns the paths beneath it.
      const page = /^\/(app|admin)(\/|$)/.exec(path)?.[1]
      if (page) return reply.sendFile(`${page}/index.html`)
      return sendHome(reply)
    })
  }

  if (config.APPS_DIR && existsSync(config.APPS_DIR)) {
    await app.register(serveStatic, {
      root: config.APPS_DIR,
      prefix: "/files/",
      decorateReply: false,
      cacheControl: false,
      index: false,
      setHeaders: (reply, path) => {
        void reply.header("cache-control", "no-cache")
        if (!path.endsWith(".json")) void reply.header("content-disposition", "attachment")
      },
    })
  }

  const stopWorker = config.ROLES.includes("worker") ? startWorker(ctx) : undefined
  app.addHook("preClose", () => gateway.drain())
  app.addHook("onClose", async () => {
    await stopWorker?.()
    state.close()
    await pool.end()
  })
  return { app, ctx }
}
