import type { Database } from "@whispr/database"
import type { FastifyRequest } from "fastify"
import type { BlobStore } from "./blob-store.ts"
import type { Config } from "./config.ts"
import type { RateLimiter, SharedState } from "./shared-state.ts"

export interface Context {
  config: Config
  db: Database
  state: SharedState
  limiter: RateLimiter
  blobs: BlobStore
  startedAt: number
  connections: () => number
}

export interface Auth {
  userId: string
  username: string
  deviceId: string
  approved: boolean
  admin: boolean
  tokenHash: string
}
declare module "fastify" {
  interface FastifyRequest {
    auth: Auth | null
  }
}

export const clientAddress = (config: Config, request: FastifyRequest): string => {
  const header = config.CLIENT_IP_HEADER && request.headers[config.CLIENT_IP_HEADER]
  return (Array.isArray(header) ? header[0] : header) || request.ip
}
