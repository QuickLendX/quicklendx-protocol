/**
 * Exact BigInt financial helpers for QuickLendX.
 * Never converts i128 strings to Number() to prevent IEEE-754 precision loss.
 */

export { formatAtomicAmount } from "@/app/lib/format/amount";

/**
 * Computes implied return percentage from bid_amount and expected_return using BigInt basis points:
 * `(expected_return - bid_amount) * 10000n / bid_amount`
 * Formatted as a percentage with 2 decimals (e.g., "5.00%").
 * A bid of "0" (or invalid/non-positive bid) returns "—" (no division by zero).
 */
export function computeImpliedReturn(
  bidAmount: string,
  expectedReturn: string
): string {
  try {
    const bid = BigInt(bidAmount.trim());
    const expected = BigInt(expectedReturn.trim());

    const zero = BigInt(0);
    if (bid <= zero) {
      return "\u2014";
    }

    const bps = ((expected - bid) * BigInt(10000)) / bid;
    const isNegative = bps < zero;
    const absBps = isNegative ? -bps : bps;

    const hundred = BigInt(100);
    const whole = absBps / hundred;
    const frac = (absBps % hundred).toString().padStart(2, "0");

    return `${isNegative ? "-" : ""}${whole.toString()}.${frac}%`;
  } catch {
    return "\u2014";
  }
}

/**
 * Checks whether an invoice ID is a valid 0x-prefixed hexadecimal string.
 */
export function isValidHexInvoiceId(id: string): boolean {
  return /^0x[0-9a-fA-F]+$/.test(id);
}
