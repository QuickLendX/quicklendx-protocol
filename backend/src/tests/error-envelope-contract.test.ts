import { expect, request } from '../test-setup'
import { errorEnvelopeSchema } from '../../middleware/validation'

describe('Error Envelope Contract', () => {
  /**
   * Drives a representative failing request per router and validates
   * the body against the zod error envelope schema.
   * The contract test fails if a new handler returns a different shape.
   */

  it('bids - getBestBid returns 404 with error envelope when no best bid', async () => {
    const res = await request.get('/v1/bids/best-bid')
      .set('X-Request-Id', 'test-123')
      .query({ invoiceId: 'inv-abc' })

    expect(res.status).toBe(404)
    const body = res.body
    // Validate against the shared schema
    const result = errorEnvelopeSchema.safeParse(body)
    expect(result.success).toBe(true)
    expect(result.body.error.message).toBe('No best bid found for this invoice')
    expect(result.body.error.code).toBe('NO_BEST_BID')
    expect(result.body.error.request_id).toBe('test-123')
  })

  it('bids - createBid returns 400 with error envelope for invalid amount', async () => {
    const res = await request.post('/v1/bids')
      .set('X-Request-Id', 'test-456')
      .send({ amount: -1, invoice_id: 'inv-abc', bid_type: 'best' })

    expect(res.status).toBe(400)
    const body = res.body
    const result = errorEnvelopeSchema.safeParse(body)
    expect(result.success).toBe(true)
    expect(result.body.error.code).toMatch(/INSUFFICIENT_FUNDS|BID_TOO_LOW/)
    expect(result.body.error.request_id).toBe('test-456')
  })

  it('reconciliation - getDriftReports returns 400 with error envelope for invalid limit', async () => {
    const res = await request.get('/v1/reconciliation/drift-reports')
      .query({ limit: 'invalid' })

    expect(res.status).toBe(400)
    const body = res.body
    const result = errorEnvelopeSchema.safeParse(body)
    expect(result.success).toBe(true)
    expect(result.body.error.code).toBe('INVALID_LIMIT')
    expect(result.body.error.message).toBe('Invalid limit parameter')
  })

  it('reconciliation - triggerBackfill returns 400 with error envelope for invalid limit', async () => {
    const res = await request.post('/v1/reconciliation/backfill')
      .send({ limit: -5 })

    expect(res.status).toBe(400)
    const body = res.body
    const result = errorEnvelopeSchema.safeParse(body)
    expect(result.success).toBe(true)
    expect(result.body.error.code).toBe('INVALID_LIMIT')
  })

  it('monitoring - webhook 503 branch returns error envelope', async () => {
    const res = await request.post('/v1/monitoring/webhook')

    expect(res.status).toBe(503)
    const body = res.body
    const result = errorEnvelopeSchema.safeParse(body)
    expect(result.success).toBe(true)
    expect(result.body.error.code).toBe('SERVICE_UNAVAILABLE')
    expect(result.body.error.message).toContain('Service Unavailable')
    expect(result.body.error.request_id).toBeDefined()
  })

  it('validation errors return error envelope via sendValidationError', async () => {
    const res = await request.post('/v1/bids')
      .send({ amount: 'not-a-number', invoice_id: 'invalid', bid_type: 'best' })

    expect(res.status).toBe(400)
    const body = res.body
    const result = errorEnvelopeSchema.safeParse(body)
    expect(result.success).toBe(true)
    expect(result.body.error.code).toBe('VALIDATION_ERROR')
    expect(result.body.error.request_id).toBeDefined()
    // Verify details/issues are present
    expect(result.body.error.details).toBeDefined()
  })
})