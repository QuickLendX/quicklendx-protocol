import { z } from 'zod'

/**
 * ZOD schema for error envelope validation.
 * Ensures every 4xx/5xx response body conforms to { error: { message, code, request_id, details? } }
 */
export const errorEnvelopeSchema = z.object({
  error: z.object({
    message: z.string(),
    code: z.string(),
    request_id: z.string().optional(),
    details: z.unknown().optional(),
  }),
})

/**
 * ZOD schema for request body validation (example patterns used across routes).
 */
export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(10),
})

/**
 * ZOD schema for create bid request.
 */
export const createBidSchema = z.object({
  amount: z.coerce.number().positive(),
  invoice_id: z.string().uuid(),
  bid_type: z.enum(['best', 'partial', 'full']),
})

/**
 * Extracts and redacts sensitive fields from a ZOD error object,
 * then re-emits through sendError for consistent envelope shape.
 */
export function sendValidationError(
  err: z.ZodError,
  res: {
    status: (code: number) => { json: (body: object) => void }
    json: (body: object) => void
    setHeader: (key: string, value: string) => void
  },
  req: unknown
): void {
  const formattedIssues = err.issues.map((issue) => {
    // Redact sensitive paths (e.g., passwords, secret keys)
    const path = issue.path.join('.')
    const safePath = path.replace(/(password|secret|key)/i, '**REDACTED**')
    return { message: issue.message, path: safePath }
  })

  const httpError = new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
    issues: formattedIssues,
  })
  sendError(res, req, httpError)
}