import { HttpError, sendError, requestIdOf } from './HttpError'

/**
 * Global error handler that normalizes all errors through sendError.
 * Preserves existing exposeDetails rules and redaction behaviour.
 */
export function errorHandler(
  err: unknown,
  req: unknown,
  res: {
    status: (code: number) => { json: (body: object) => void }
    json: (body: object) => void
    setHeader: (key: string, value: string) => void
  }
): void {
  // If it's our HttpError, send standardized response
  if (err instanceof HttpError) {
    return sendError(res, req, err)
  }

  // If it's a ZOD validation error, normalize it
  if (err && typeof err === 'object' && 'issues' in err) {
    const validationError = err as { issues: Array<{ message: string; path: unknown[] }> }
    const messages = validationError.issues.map((issue: any) => issue.message)
    const httpError = new HttpError(400, 'VALIDATION_ERROR', messages[0] || 'Validation failed', {
      issues: validationError.issues,
    })
    return sendError(res, req, httpError)
  }

  // Default error - treat as internal server error
  const httpError = new HttpError(500, 'INTERNAL_ERROR', 'Internal server error')
  sendError(res, req, httpError)
}

/**
 * Validation error handler that uses sendError for consistent output.
 * Integrates with ZOD's sendValidationError to normalize the envelope.
 */
export function validationErrorHandler(
  err: unknown,
  req: unknown,
  res: {
    status: (code: number) => { json: (body: object) => void }
    json: (body: object) => void
    setHeader: (key: string, value: string) => void
  }
): void {
  if (err && typeof err === 'object' && 'issues' in err) {
    const validationError = err as { issues: Array<{ message: string; path: unknown[] }> }
    const messages = validationError.issues.map((issue: any) => issue.message)
    const httpError = new HttpError(400, 'VALIDATION_ERROR', messages[0] || 'Validation failed', {
      issues: validationError.issues,
    })
    return sendError(res, req, httpError)
  }

  // Fallback
  const httpError = new HttpError(500, 'INTERNAL_ERROR', 'Internal server error')
  sendError(res, req, httpError)
}