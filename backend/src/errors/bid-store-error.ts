/**
 * Typed errors for BidStore.
 *
 * `BidStore` used to signal every failure with a bare `Error` and let callers
 * branch on `error.message.includes("Invoice not found")`. That made the
 * controller depend on copy, so a wording change silently turned a 400 into a
 * 500. Each failure now carries a stable `code`, while the message strings stay
 * byte-for-byte the same so existing string checks (and clients that log the
 * message) keep working until the controller layer moves to `code` matching.
 */

/** Stable, machine-readable failure reasons emitted by `BidStore`. */
export type BidStoreErrorCode =
  | "INVOICE_NOT_FOUND"
  | "INVOICE_NOT_BIDDABLE"
  | "DUPLICATE_ACTIVE_BID"
  | "INVALID_AMOUNT"
  | "INVALID_RETURN";

export class BidStoreError extends Error {
  readonly code: BidStoreErrorCode;

  constructor(code: BidStoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = "BidStoreError";
    this.code = code;
    if (options && "cause" in options) {
      // Node 16+ supports Error.cause; keep it attached when available.
      (this as { cause?: unknown }).cause = options.cause;
    }
  }

  /** Invoice id does not exist in the local index. */
  static invoiceNotFound(invoiceId: string): BidStoreError {
    return new BidStoreError("INVOICE_NOT_FOUND", `Invoice not found: ${invoiceId}`);
  }

  /** Invoice exists but is not in Verified status, so it accepts no bids. */
  static invoiceNotBiddable(status: string): BidStoreError {
    return new BidStoreError(
      "INVOICE_NOT_BIDDABLE",
      `Cannot place bid on invoice with status ${status}. Only Verified invoices accept bids.`
    );
  }

  /** The investor already holds an active (Placed) bid on this invoice. */
  static duplicateActiveBid(investor: string): BidStoreError {
    return new BidStoreError(
      "DUPLICATE_ACTIVE_BID",
      `Investor ${investor} already has an active bid on this invoice`
    );
  }

  /** bid_amount is not a positive integer string, or is below the floor of 1. */
  static invalidAmount(detail?: string): BidStoreError {
    return new BidStoreError(
      "INVALID_AMOUNT",
      detail ?? "Bid amount must be at least 1"
    );
  }

  /** expected_return is unparseable or below bid_amount. */
  static invalidReturn(detail?: string): BidStoreError {
    return new BidStoreError(
      "INVALID_RETURN",
      detail ?? "Expected return must be greater than or equal to bid amount"
    );
  }

  /** Narrowing helper for `catch` blocks and controllers. */
  static isBidStoreError(error: unknown): error is BidStoreError {
    return (
      error instanceof BidStoreError ||
      (typeof error === "object" &&
        error !== null &&
        (error as { name?: string }).name === "BidStoreError")
    );
  }
}
