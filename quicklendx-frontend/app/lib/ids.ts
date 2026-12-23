/**
 * Shared identifier helpers for route parameters.
 *
 * On-chain identifiers are hex strings prefixed with `0x`. The backend enforces
 * the same shape in `backend/src/validators/shared.ts` (`hexStringSchema`:
 * `/^0x[a-fA-F0-9]+$/`), so the frontend mirrors it here to reject malformed
 * ids before a request is ever made.
 */

/** Matches the backend's `hexStringSchema` (`0x` followed by hex digits). */
const HEX_ID_PATTERN = /^0x[a-fA-F0-9]+$/;

/**
 * Type guard for on-chain hex identifiers.
 *
 * @example
 * isHexId("0x1a");   // true
 * isHexId("REC-1");  // false
 * isHexId("0x");     // false
 * isHexId("0xZZ");   // false
 */
export function isHexId(value: unknown): value is string {
  return typeof value === "string" && HEX_ID_PATTERN.test(value);
}

export interface TruncateAddressOptions {
  /** Characters kept at the start. Defaults to 6. */
  prefix?: number;
  /** Characters kept at the end. Defaults to 4. */
  suffix?: number;
}

/**
 * Truncates an address or id in the middle, e.g. "GBBXKX…R4KZ".
 *
 * Values at most three characters longer than `prefix + suffix` are returned
 * unchanged, since the ellipsis would hide almost nothing.
 * Spec: docs/ux/wallet-connect.md §4.1
 */
export function truncateAddress(
  address: string,
  { prefix = 6, suffix = 4 }: TruncateAddressOptions = {}
): string {
  if (!address || address.length <= prefix + suffix + 3) {
    return address;
  }

  return `${address.slice(0, prefix)}…${address.slice(address.length - suffix)}`;
}
