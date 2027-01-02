const FORMULA_PREFIX_RE = /^[=+\-@]/;

/**
 * Neutralizes CSV formula-injection payloads (Excel/Sheets/Calc) by prefixing
 * string cells that start with =, +, -, or @ with a single quote.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = String(value);
  if (raw.length === 0) return "";
  return FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
}

/**
 * Sanitizes and RFC-4180-escapes a single CSV cell.
 */
export function escapeCsvCell(value: unknown): string {
  const sanitized = sanitizeCsvCell(value);
  if (/[",\r\n]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}
