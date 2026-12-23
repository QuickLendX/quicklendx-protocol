const FORMULA_LEADING_RE = /^[=+\-@\t\r]/;
const NEEDS_QUOTING_RE = /[,"\r\n]/;

/**
 * Encode a single value as an RFC 4180 CSV cell, neutralizing spreadsheet
 * formula injection by prefixing formula-leading values with a single quote.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  let str = String(value);

  if (FORMULA_LEADING_RE.test(str)) {
    str = `'${str}`;
  }

  if (NEEDS_QUOTING_RE.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

/**
 * Encode an array of values as a single RFC 4180 CSV row (without trailing newline).
 */
export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(",");
}
