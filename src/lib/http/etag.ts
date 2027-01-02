import { createHash } from "crypto";

export function computeEtag(payload: unknown): string {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
  const digest = createHash("sha256").update(serialized).digest("hex").slice(0, 16);
  return `"${digest}"`;
}

export function isIfNoneMatch(headerValue: string | null, etag: string): boolean {
  if (!headerValue) return false;
  const normalizedTarget = etag.replace(/^W\//, "").trim();
  return headerValue
    .split(",")
    .map((part) => part.trim())
    .some((candidate) => {
      if (candidate === "*") return true;
      return candidate.replace(/^W\//, "") === normalizedTarget;
    });
}
