import { createPrivateKey } from "node:crypto"
import { z } from "zod"

/** Compose passes an empty string for what isn't set. */
const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined)

const origin = z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin)

const toPem = (key: string) => `-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----`
const isKey = (key: string) => {
  try {
    return !!createPrivateKey(toPem(key))
  } catch {
    return false
  }
}

const env = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** Needed as soon as more than one process runs. Without it, events stay in this process. */
    REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
    ORIGIN: origin,
    /** Where this server was before. Browsers keep messages per address, so it has to keep working. */
    OLD_ORIGIN: optional.pipe(origin.optional()),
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
    /** Set both to receive email from outside. See DEPLOYMENT.md. */
    MAIL_DOMAIN: optional.transform((value) => value?.toLowerCase()),
    /** Proves that email comes from what receives it for the domain. */
    MAIL_SECRET: optional.pipe(z.string().min(32).optional()),
    /**
     * Takes email to send: a mail server at smtps://user:password@host, or something that works as
     * the Worker in infrastructure/mail does. On a private network smtp:// works too. Without it,
     * none goes out.
     */
    MAIL_SEND_URL: optional.pipe(
      z
        .url({ protocol: /^(https?|smtps?)$/ })
        .refine((url) => !url.startsWith("smtp:") || !new URL(url).username, {
          message: "Use smtps:// with a password, or it can be read on the way",
        })
        .optional(),
    ),
    /** The DNS server to ask whether a domain takes email. Tests set it, otherwise the system knows. */
    MAIL_DNS: optional,
    /** Signs what goes to a mail server, for the DNS record whispr._domainkey. PKCS #8 in base64. */
    MAIL_DKIM_KEY: optional.pipe(
      z
        .string()
        .refine(isKey, { message: "MAIL_DKIM_KEY has to be a private key in base64" })
        .transform(toPem)
        .optional(),
    ),
    /** Lets people add a recovery email. Keep it: without it, the ones they added stop working. */
    RECOVERY_KEY: optional.pipe(z.string().min(32).optional()),
    /** A second address of this server that shows only mail. */
    MAIL_ORIGIN: optional.pipe(origin.optional()),
  })
  .refine(({ MAIL_DOMAIN, MAIL_SECRET }) => !MAIL_DOMAIN === !MAIL_SECRET, {
    message: "Set MAIL_DOMAIN and MAIL_SECRET together",
  })
  .refine(
    ({ MAIL_DOMAIN, MAIL_SEND_URL, MAIL_ORIGIN }) => MAIL_DOMAIN || !(MAIL_SEND_URL || MAIL_ORIGIN),
    {
      message: "MAIL_SEND_URL and MAIL_ORIGIN need MAIL_DOMAIN",
    },
  )
  .refine(({ RECOVERY_KEY, MAIL_SEND_URL }) => !RECOVERY_KEY || MAIL_SEND_URL, {
    message: "RECOVERY_KEY needs MAIL_SEND_URL",
  })
  .refine(
    ({ ORIGIN, OLD_ORIGIN, MAIL_ORIGIN }) =>
      !MAIL_ORIGIN || ![ORIGIN, OLD_ORIGIN].includes(MAIL_ORIGIN),
    {
      message: "MAIL_ORIGIN has to be an address of its own",
    },
  )
export type Config = z.infer<typeof env>

export function loadConfig(source: NodeJS.ProcessEnv | Record<string, string>): Config {
  const parsed = env.safeParse(source)
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}
