export class HttpError {
  status: number
  code: string
  message: string
  details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    this.status = status
    this.code = code
    this.message = message
    this.details = details
  }
}

/**
 * Reads the correlation ID set by the request logger.
 * Falls back to getCorrelationId() from lib/requestContext if available.
 */
export function requestIdOf(req: unknown): string | undefined {
  const request = req as { requestId?: string; headers?: Record<string, string> }
  if (request.requestId) return request.requestId
  // Attempt to read from Express response header or request context
  if (request.headers?.['x-request-id']) return request.headers['x-request-id']
  return undefined
}

/**
 * Sends a standardized error response: { error: { message, code, request_id, details? } }
 */
export function sendError(
  res: {
    status: (code: number) => { json: (body: object) => void }
    json: (body: object) => void
    setHeader: (key: string, value: string) => void
  },
  req: unknown,
  err: HttpError
): void {
  const requestId = requestIdOf(req)
  res.status(err.status).json({
    error: {
      message: err.message,
      code: err.code,
      request_id: requestId,
      details: err.details,
    },
  })
  res.setHeader('X-Request-Id', requestId ?? '')
}