/**
 * Tests for X-RateLimit-Remaining and X-RateLimit-Reset headers on
 * POST /api/telemetry/batch (#11023).
 *
 * Headers must appear on both 201 (allowed) and 429 (blocked) responses so
 * edge gateways can pace uploads without a separate inspect call.
 */
import { POST } from "@/app/api/telemetry/batch/route";
import { rateLimit, getRateLimitInfo } from "@/lib/rateLimit";
import { NextRequest } from "next/server";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    venueTelemetry: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  },
}));

jest.mock("@/lib/rateLimit", () => ({
  rateLimit: jest.fn(),
  getRateLimitInfo: jest.fn(),
  getClientIp: jest.fn().mockReturnValue("10.0.0.1"),
}));

const mockRateLimit = rateLimit as jest.Mock;
const mockGetRateLimitInfo = getRateLimitInfo as jest.Mock;

const BASE_URL = "http://localhost/api/telemetry/batch";
const VALID_READING = { venueId: "venue-1", value: 50 };

function makeRequest(body: unknown = { readings: [VALID_READING] }) {
  return new NextRequest(BASE_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "10.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  // Default: allowed, 42 remaining, reset in ~60 s
  mockRateLimit.mockResolvedValue(true);
  mockGetRateLimitInfo.mockResolvedValue({
    remaining: 42,
    resetTime: Date.now() + 60_000,
    count: 18,
    isLimited: false,
  });
  // Clear env tokens so gateway auth passes in test mode
  delete process.env.GATEWAY_API_TOKEN;
  delete process.env.TELEMETRY_GATEWAY_TOKEN;
  delete process.env.WORKER_SECRET;
});

describe("POST /api/telemetry/batch — rate-limit diagnostic headers (#11023)", () => {
  it("includes X-RateLimit-Remaining and X-RateLimit-Reset on 201 response", async () => {
    const res = await POST(makeRequest());

    expect(res.status).toBe(201);
    expect(res.headers.get("X-RateLimit-Remaining")).not.toBeNull();
    expect(res.headers.get("X-RateLimit-Reset")).not.toBeNull();

    const remaining = Number(res.headers.get("X-RateLimit-Remaining"));
    const reset = Number(res.headers.get("X-RateLimit-Reset"));

    expect(remaining).toBe(42);
    expect(reset).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it("includes X-RateLimit-Remaining: 0 and X-RateLimit-Reset on 429 response", async () => {
    mockRateLimit.mockResolvedValue(false);
    mockGetRateLimitInfo.mockResolvedValue({
      remaining: 0,
      resetTime: Date.now() + 55_000,
      count: 60,
      isLimited: true,
    });

    const res = await POST(makeRequest());

    expect(res.status).toBe(429);
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");

    const reset = Number(res.headers.get("X-RateLimit-Reset"));
    expect(reset).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it("X-RateLimit-Reset is an epoch-second integer (not milliseconds)", async () => {
    const res = await POST(makeRequest());

    const reset = Number(res.headers.get("X-RateLimit-Reset"));
    // epoch-seconds for near-future dates are 10-digit numbers
    expect(reset).toBeGreaterThanOrEqual(1_000_000_000);
    expect(reset).toBeLessThan(10_000_000_000);
  });

  it("X-RateLimit-Remaining reflects getRateLimitInfo remaining count", async () => {
    mockGetRateLimitInfo.mockResolvedValue({
      remaining: 7,
      resetTime: Date.now() + 30_000,
      count: 53,
      isLimited: false,
    });

    const res = await POST(makeRequest());
    expect(res.status).toBe(201);
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("7");
  });
});
