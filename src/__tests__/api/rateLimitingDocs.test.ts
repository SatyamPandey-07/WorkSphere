import {
  RATE_TIERS,
  TIER_CONFIGS,
  matchRateTier,
} from "@/lib/rateLimit/config";
import {
  SENSITIVE_RATE_LIMIT_RULES,
  matchSensitiveRateLimit,
} from "@/lib/rateLimit/slidingWindowRateLimiter";
import {
  createRateLimitResponse,
  memTieredRateLimit,
  resetRateLimit,
} from "@/lib/rateLimit";
import { isRecoverableRedisError } from "@/lib/rateLimit/tokenBucketFallback";

// Checks selected behavior that docs/api/rate-limiting.md describes. It does not read the guide, so keep the doc in sync by hand.
describe("rate limiting guide matches the code (#9745)", () => {
  it("documents the route tier limits", () => {
    expect([
      RATE_TIERS.search.limit,
      RATE_TIERS.auth.limit,
      RATE_TIERS.mutations.limit,
      RATE_TIERS.telemetry.limit,
    ]).toEqual([60, 30, 10, 120]);
    expect(Object.values(RATE_TIERS).every((t) => t.windowMs === 60_000)).toBe(
      true,
    );
  });

  it("documents the sensitive sliding-window rules", () => {
    expect(SENSITIVE_RATE_LIMIT_RULES.auth).toMatchObject({
      namespace: "strict-auth",
      limit: 30,
      windowMs: 60_000,
    });
    expect(SENSITIVE_RATE_LIMIT_RULES.bookings).toMatchObject({
      namespace: "strict-bookings",
      limit: 10,
      windowMs: 60_000,
    });
    expect(SENSITIVE_RATE_LIMIT_RULES.pay).toMatchObject({
      namespace: "strict-pay",
      limit: 5,
      windowMs: 60_000,
    });
    expect(matchSensitiveRateLimit("/api/auth/session")?.scope).toBe("auth");
    expect(matchSensitiveRateLimit("/api/authors")).toBeNull();
  });

  it("documents the user tiers", () => {
    expect(TIER_CONFIGS.anonymous).toMatchObject({
      limit: 10,
      windowMs: 900_000,
    });
    expect(TIER_CONFIGS.authenticated).toMatchObject({
      limit: 60,
      windowMs: 900_000,
    });
    expect(TIER_CONFIGS.public).toMatchObject({ limit: 60, windowMs: 60_000 });
    expect(TIER_CONFIGS.admin).toMatchObject({ limit: 120, windowMs: 60_000 });
    expect(TIER_CONFIGS.webhooks).toMatchObject({
      limit: 1000,
      windowMs: 60_000,
    });
  });

  it("documents which paths are matched and which are exempt", () => {
    expect(matchRateTier("/api/venues")?.name).toBe("search");
    expect(matchRateTier("/api/venues/v1/reviews", "GET")?.name).toBe("search");
    expect(matchRateTier("/api/venues/v1/reviews", "POST")?.name).toBe(
      "mutations",
    );
    expect(matchRateTier("/api/telemetry/batch", "POST")?.name).toBe(
      "telemetry",
    );
    expect(matchRateTier("/api/csrf")?.name).toBe("auth");
    expect(matchRateTier("/api/webhooks")).toBeNull();
    expect(matchRateTier("/api/cron/cleanup")).toBeNull();
    expect(matchRateTier("/api/unknown")).toBeNull();
  });

  it("documents the route-level 429 payload and headers", async () => {
    const res = createRateLimitResponse({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfter: 7,
      reset: 1767225612,
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: "Too many requests. Please try again later.",
      retryAfter: 7,
      limit: 10,
      remaining: 0,
      reset: 1767225612,
    });
    expect(res.headers.get("Retry-After")).toBe("7");
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
  });

  it("documents in-memory tiered fallback behavior (blocks after the limit)", () => {
    resetRateLimit();
    const cfg = { limit: 2, windowMs: 60_000, windowDuration: "1 m" as const };
    expect(memTieredRateLimit("docs", "anonymous", "ip", cfg).allowed).toBe(
      true,
    );
    expect(memTieredRateLimit("docs", "anonymous", "ip", cfg).allowed).toBe(
      true,
    );
    const blocked = memTieredRateLimit("docs", "anonymous", "ip", cfg);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThanOrEqual(1);
  });

  it("documents which Redis errors trigger the fallback", () => {
    for (const err of [
      { status: 503 },
      { code: "ETIMEDOUT" },
      { code: "ECONNREFUSED" },
      new Error("Redis rate-limit check timed out"),
    ]) {
      expect(isRecoverableRedisError(err)).toBe(true);
    }
    expect(isRecoverableRedisError(new Error("syntax error"))).toBe(false);
  });
});
