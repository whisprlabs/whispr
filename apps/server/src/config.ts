import { z } from "zod"

const env = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Needed as soon as more than one process runs. Without it, events stay in this process. */
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  ORIGIN: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(0).max(65_535).default(4600),
  BLOB_DIR: z.string().min(1),
  /** All files from everyone together. */
  UPLOAD_LIMIT_MB: z.coerce.number().positive().default(5000),
  /** Uploads and messages pause when the disk has less free space than this. */
  MIN_FREE_DISK_MB: z.coerce.number().min(0).default(1000),
  WEB_DIR: z.string().optional(),
  /** Installers for the desktop and Android apps, with the apps.json that lists them. */
  APPS_DIR: z.string().optional(),
  ROLES: z
    .string()
    .default("api,gateway,worker")
    .transform((value) => value.split(",").map((role) => role.trim()))
    .pipe(z.array(z.enum(["api", "gateway", "worker"])).min(1)),
  /** Header your reverse proxy sets to the client address, for rate limiting only. */
  CLIENT_IP_HEADER: z.string().toLowerCase().optional(),
  /** Multiplies every rate limit. Raise it for load tests. */
  RATE_LIMIT_SCALE: z.coerce.number().positive().default(1),
  LOG_LEVEL: z.enum(["silent", "error", "warn", "info", "debug"]).default("info"),
})
export type Config = z.infer<typeof env>

export function loadConfig(source: NodeJS.ProcessEnv | Record<string, string>): Config {
  const parsed = env.safeParse(source)
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}
