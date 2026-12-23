import { HttpError, sendError, requestIdOf } from '../middleware/HttpError'

/**
 * getDriftReports - previously returned { error: "Invalid limit" }
 * Now returns standardized error envelope.
 */
export function getDriftReports(limit: unknown) {
  const limitNum = typeof limit === 'number' ? limit : Number(limit)

  if (isNaN(limitNum) || limitNum <= 0) {
    const httpError = new HttpError(400, 'INVALID_LIMIT', 'Invalid limit parameter')
    throw httpError
  }

  // Simulated drift reports return
  return { driftReports: [], total: 0 }
}

/**
 * triggerBackfill - previously returned { error: "Invalid limit" }
 * Now returns standardized error envelope.
 */
export function triggerBackfill(limit: unknown) {
  const limitNum = typeof limit === 'number' ? limit : Number(limit)

  if (isNaN(limitNum) || limitNum <= 0) {
    const httpError = new HttpError(400, 'INVALID_LIMIT', 'Invalid limit parameter')
    throw httpError
  }

  // Simulated backfill trigger
  return { backfillTriggered: true, limit: limitNum }
}