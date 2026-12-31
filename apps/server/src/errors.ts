import type { ErrorCode } from "@whispr/protocol"

export class HttpError extends Error {
  readonly status: number
  readonly code: ErrorCode

  constructor(status: number, code: ErrorCode, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}
export const notFound = (what = "Not found") => new HttpError(404, "not_found", what)
export const forbidden = (why = "You can't do that") => new HttpError(403, "forbidden", why)

export const isUniqueViolation = (error: unknown): boolean => {
  const code = (e: unknown) => (e as { code?: string } | undefined)?.code
  return code(error) === "23505" || code((error as { cause?: unknown })?.cause) === "23505"
}
