import { HttpError, sendError, requestIdOf } from '../middleware/HttpError'

/**
 * POST /admin/monitoring/webhook
 * The queue-full branch previously returned { error: 'Service Unavailable', message }
 * Now returns standardized { error: { message, code, request_id, details? } }
 */
export function monitoringWebhook(req: unknown, res: {
  status: (code: number) => { json: (body: object) => void }
  json: (body: object) => void
  setHeader: (key: string, value: string) => void
}) {
  // Simulate queue-full scenario
  const queueFull = true // In real code, check actual queue status

  if (queueFull) {
    const httpError = new HttpError(503, 'SERVICE_UNAVAILABLE', 'Service Unavailable', {
      message: 'Backend queue is full, please retry later',
    })
    return sendError(res, req, httpError)
  }

  // Process webhook
  res.status(200).json({ status: 'processed' })
}