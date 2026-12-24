/**
 * Appends `Origin` to an existing `Vary` header value without duplicating entries.
 */
export function appendVaryOrigin(
  existingVary: string | null | undefined,
): string {
  if (!existingVary || existingVary.trim() === "") {
    return "Origin";
  }
  const values = existingVary
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

  if (values.some((v) => v.toLowerCase() === "origin")) {
    return values.join(", ");
  }
  return [...values, "Origin"].join(", ");
}

/**
 * Applies CORS headers for allowed origins and ensures `Vary: Origin` is set
 * whenever an `Origin` header is echoed back, preventing CDN cache poisoning.
 */
export function applyCorsHeadersWithVary(
  headers: Headers,
  origin: string | null | undefined,
  allowedOrigins: readonly string[],
): Headers {
  if (!origin || !allowedOrigins.includes(origin)) {
    return headers;
  }

  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Vary", appendVaryOrigin(headers.get("Vary")));
  return headers;
}
