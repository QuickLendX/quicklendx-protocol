/**
 * Shared timestamp helpers.
 *
 * On-chain timestamps are Unix seconds, but some API payloads carry
 * milliseconds. Every formatter here renders in explicit UTC so a deadline
 * reads the same for every user (see `docs/ux/defaults-spec.md`).
 */

/** Values below this are Unix seconds; anything else is already milliseconds. */
const SECONDS_UPPER_BOUND = 10_000_000_000;

/** Converts a Unix timestamp in seconds or milliseconds to a `Date`. */
export function toDate(unix: number): Date {
  return new Date(unix < SECONDS_UPPER_BOUND ? unix * 1000 : unix);
}

function formatUtc(unix: number, options: Intl.DateTimeFormatOptions): string {
  const date = toDate(unix);
  if (Number.isNaN(date.getTime())) {
    return String(unix);
  }
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...options,
    timeZone: "UTC",
  });
}

/**
 * Formats a timestamp as a UTC date and time, e.g. "Jan 1, 2024, 09:00 AM UTC".
 * Invalid timestamps are returned as their string value.
 */
export function formatUtcDateTime(unix: number): string {
  return formatUtc(unix, {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * Formats a timestamp as a UTC calendar date, e.g. "Jan 1, 2024".
 * Invalid timestamps are returned as their string value.
 */
export function formatUtcDate(unix: number): string {
  return formatUtc(unix, {});
}
