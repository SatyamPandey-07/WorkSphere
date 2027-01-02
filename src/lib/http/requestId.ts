import { randomUUID } from "crypto";
import type { NextRequest, NextResponse } from "next/server";

export const REQUEST_ID_HEADER = "X-Request-Id";
export const MAX_REQUEST_ID_LENGTH = 128;

// Safe opaque token pattern (no whitespace, control chars, or header-injection chars).
// Accepts UUIDs, trace IDs, and standard client-supplied correlation tokens.
const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;

/**
 * Returns true if the supplied value is a valid X-Request-Id token.
 */
export function isValidRequestId(
  value: string | null | undefined,
): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_REQUEST_ID_LENGTH &&
    SAFE_REQUEST_ID_PATTERN.test(trimmed)
  );
}

/**
 * Preserves a valid incoming X-Request-Id header (trimmed) or generates a new UUID v4.
 */
export function resolveRequestId(request: Request | NextRequest): string {
  const incoming = request.headers.get(REQUEST_ID_HEADER);
  if (isValidRequestId(incoming)) {
    return incoming.trim();
  }
  return randomUUID();
}

/**
 * Wraps a Next.js App Router handler so every returned response (success or error)
 * carries the resolved X-Request-Id header without altering body, status, or other headers.
 */
export function withRequestId<
  T extends (
    req: NextRequest,
    ...args: any[]
  ) => Promise<NextResponse | Response>,
>(handler: T): T {
  return (async (req: NextRequest, ...args: any[]) => {
    const requestId = resolveRequestId(req);
    const response = await handler(req, ...args);
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  }) as T;
}
