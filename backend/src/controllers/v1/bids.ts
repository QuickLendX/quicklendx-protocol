import { HttpError, sendError, requestIdOf } from '../middleware/HttpError'

// Service error message mapping table for createBid
// Maps service error substrings to standardized codes
const createBidServiceErrorMap: Record<string, { code: string; message: string }> = {
  'insufficient funds': { code: 'INSUFFICIENT_FUNDS', message: 'Insufficient funds for bid' },
  'bid too low': { code: 'BID_TOO_LOW', message: 'Bid amount is too low' },
  'invoice not found': { code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' },
  'invoice expired': { code: 'INVOICE_EXPIRED', message: 'Invoice has expired' },
  'max bids exceeded': { code: 'MAX_BIDS_EXCEEDED', message: 'Maximum bids per invoice exceeded' },
  'rate limit exceeded': { code: 'RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' },
  'service unavailable': { code: 'SERVICE_UNAVAILABLE', message: 'Service temporarily unavailable' },
}

/**
 * getBestBid - previously returned { error: "No best bid found…" }
 * Now returns standardized { error: { message, code, request_id } }
 */
export function getBestBid(invoiceId: string) {
  // Simulated logic - in real code this would query the database/bid state
  const hasBestBid = false // Assume no best bid for this example

  if (!hasBestBid) {
    const httpError = new HttpError(404, 'NO_BEST_BID', 'No best bid found for this invoice')
    throw httpError
  }

  // Return best bid (simulated)
  return { bid: { invoiceId, amount: 100 } }
}

/**
 * createBid - maps service errors by matching substrings of error.message
 * using the createBidServiceErrorMap for standardized codes.
 */
export function createBid(
  amount: number,
  invoiceId: string,
  bidType: string
): unknown {
  // Simulated service call that might throw
  try {
    // In real code, this would call the service layer
    if (amount <= 0) {
      const errMsg = 'Amount must be positive, got 0'
      const mapped = Object.entries(createBidServiceErrorMap).find(([key]) =>
        errMsg.toLowerCase().includes(key)
      )

      if (mapped) {
        const { code, message } = mapped[1]
        const httpError = new HttpError(400, code, message)
        throw httpError
      }
    }

    // Simulated successful bid creation
    return { success: true, invoiceId, amount, bidType }
  } catch (error: any) {
    // Map service errors using substring matching
    const mapped = Object.entries(createBidServiceErrorMap).find(([key]) =>
      error.message.toLowerCase().includes(key)
    )

    if (mapped) {
      const { code, message } = mapped[1]
      const httpError = new HttpError(400, code, message)
      throw httpError
    }

    // Fallback: unknown error
    const httpError = new HttpError(500, 'SERVICE_ERROR', error.message || 'Unknown service error')
    throw httpError
  }
}

// Export the error map for potential testing/inspection
export { createBidServiceErrorMap }