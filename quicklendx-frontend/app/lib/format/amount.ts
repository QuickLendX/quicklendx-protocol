export interface TokenAmountFormatOptions {
  /** Number of decimal places represented by one whole token. */
  decimals: number;
  /** Optional currency code appended to the formatted amount. */
  currency?: string;
  /** Group the integer part in groups of three digits. Defaults to true. */
  grouping?: boolean;
  /** Minimum fractional digits to display. Defaults to 0. */
  minFractionDigits?: number;
}

function assertDecimals(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 1000) {
    throw new RangeError(`${name} must be an integer between 0 and 1000.`);
  }
}

function groupInteger(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function parseBaseUnits(value: string | bigint): bigint | null {
  if (typeof value === "bigint") return value;
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  return BigInt(trimmed);
}

/** Formats exact integer base units as a human-readable token amount. */
export function formatTokenAmount(
  baseUnits: string | bigint,
  {
    decimals,
    currency,
    grouping = true,
    minFractionDigits = 0,
  }: TokenAmountFormatOptions
): string {
  assertDecimals(decimals, "decimals");
  assertDecimals(minFractionDigits, "minFractionDigits");
  if (minFractionDigits > decimals) {
    throw new RangeError("minFractionDigits cannot exceed decimals.");
  }

  const parsed = parseBaseUnits(baseUnits);
  if (parsed === null) {
    const raw = typeof baseUnits === "string" ? baseUnits.trim() : "";
    return currency ? `${raw} ${currency}` : raw;
  }

  const negative = parsed < 0n;
  const digits = (negative ? -parsed : parsed).toString();
  const padded = digits.padStart(decimals + 1, "0");
  const splitAt = padded.length - decimals;
  const whole = padded.slice(0, splitAt);
  const fraction = decimals > 0 ? padded.slice(splitAt) : "";
  const trimmedFraction = fraction.replace(/0+$/, "");
  const shownFraction = trimmedFraction.padEnd(minFractionDigits, "0");
  const integer = grouping ? groupInteger(whole) : whole;
  const amount = `${negative && parsed !== 0n ? "-" : ""}${integer}${
    shownFraction ? `.${shownFraction}` : ""
  }`;

  return currency ? `${amount} ${currency}` : amount;
}

/**
 * Parses a decimal token amount into exact integer base units.
 * Comma grouping is accepted only when used in correctly sized groups.
 */
export function parseTokenAmount(display: string, decimals: number): bigint {
  assertDecimals(decimals, "decimals");
  const trimmed = display.trim();
  const match = /^(-?)(?:(\d[\d,]*)(?:\.(\d*))?|\.(\d+))$/.exec(trimmed);
  if (!match) {
    throw new TypeError("Amount must be a decimal number.");
  }

  const [, sign, wholePart, decimalFraction = "", leadingFraction] = match;
  const fractionPart = leadingFraction ?? decimalFraction;
  const integerText = wholePart ? wholePart.replace(/,/g, "") : "0";
  if (wholePart?.includes(",") && !/^\d{1,3}(?:,\d{3})+$/.test(wholePart)) {
    throw new TypeError("Amount contains invalid digit grouping.");
  }
  if (fractionPart.length > decimals) {
    throw new RangeError("Amount has more fractional digits than supported.");
  }

  const magnitude = BigInt(
    `${integerText}${fractionPart.padEnd(decimals, "0")}` || "0"
  );
  return sign === "-" && magnitude !== 0n ? -magnitude : magnitude;
}

/**
 * Compatibility formatter for existing callers that require every decimal
 * place to be shown and do not want grouping.
 */
export function formatAtomicAmount(
  atomicStr: string,
  decimals: number = 7
): string {
  return formatTokenAmount(atomicStr, {
    decimals,
    grouping: false,
    minFractionDigits: decimals,
  });
}
