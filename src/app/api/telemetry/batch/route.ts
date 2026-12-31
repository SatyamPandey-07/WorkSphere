import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { rateLimit, getClientIp, getRateLimitInfo } from "@/lib/rateLimit";
import { defaultGatewayRegistry } from "@/lib/telemetry/gatewayAuthRegistry";

export const dynamic = "force-dynamic";

export const DEFAULT_TELEMETRY_MAX_PAST_SKEW_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_TELEMETRY_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const MIN_TELEMETRY_BATCH_SIZE = 1;
export const MAX_TELEMETRY_BATCH_SIZE = 100;
const MAX_DATE_TIMESTAMP_MS = 8_640_000_000_000_000;

/** Earliest accepted telemetry timestamp: 2000-01-01T00:00:00Z */
export const MIN_TIMESTAMP_MS = 946684800000;
/** Latest accepted telemetry timestamp: 2100-01-01T00:00:00Z */
export const MAX_TIMESTAMP_MS = 4102444800000;

/** Result returned by {@link isValidTimestampValue}. */
export interface TimestampValidationResult {
  valid: boolean;
  /** Normalised epoch-millisecond value when valid, undefined otherwise. */
  ms?: number;
}

/**
 * Validates an arbitrary timestamp value without converting it to a Date.
 * Accepts:
 * - `undefined` / `null` → valid (caller supplies a default)
 * - epoch milliseconds in [MIN_TIMESTAMP_MS, MAX_TIMESTAMP_MS]
 * - epoch seconds in [MIN_TIMESTAMP_MS/1000, MAX_TIMESTAMP_MS/1000]
 * - ISO 8601 date strings that parse to a value in the same range
 * - `Date` instances that are not `Invalid Date` and are in range
 *
 * Rejects booleans, arrays, objects, NaN, Infinity, out-of-range values,
 * and unparseable strings.
 */
export function isValidTimestampValue(
  value: unknown,
): TimestampValidationResult {
  if (value === undefined || value === null) return { valid: true };

  if (typeof value === "boolean" || Array.isArray(value) || (typeof value === "object" && !(value instanceof Date))) {
    return { valid: false };
  }

  let ms: number;

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return { valid: false };
    ms = value.getTime();
  } else if (typeof value === "number") {
    if (!Number.isFinite(value) || Number.isNaN(value)) return { valid: false };
    // Heuristic: values in the unix-seconds range for year 2000–2100
    const secMin = MIN_TIMESTAMP_MS / 1000;
    const secMax = MAX_TIMESTAMP_MS / 1000;
    if (value >= secMin && value <= secMax) {
      ms = value * 1000;
    } else if (value >= MIN_TIMESTAMP_MS && value <= MAX_TIMESTAMP_MS) {
      ms = value;
    } else {
      return { valid: false };
    }
  } else if (typeof value === "string") {
    if (value === "NaN" || value.trim() === "") return { valid: false };
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return { valid: false };
    ms = parsed;
  } else {
    return { valid: false };
  }

  if (ms < MIN_TIMESTAMP_MS || ms > MAX_TIMESTAMP_MS) return { valid: false };
  return { valid: true, ms };
}

type TelemetryTimestampInput = number | string | Date;

function parseTelemetryTimestampMs(
  value: TelemetryTimestampInput,
): number | null {
  let timestampMs: number;

  if (typeof value === "number") {
    // Numeric telemetry timestamps retain the route's existing epoch-millisecond contract.
    // Reject current-era Unix seconds instead of misreading them as milliseconds.
    if (value >= 1_000_000_000 && value < 100_000_000_000) return null;
    timestampMs = value;
  } else if (value instanceof Date) {
    timestampMs = value.getTime();
  } else {
    const timezoneLessIsoDateTime =
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
    const normalizedValue = timezoneLessIsoDateTime.test(value)
      ? `${value}Z`
      : value;
    timestampMs = Date.parse(normalizedValue);
  }

  if (
    !Number.isSafeInteger(timestampMs) ||
    Math.abs(timestampMs) > MAX_DATE_TIMESTAMP_MS ||
    !Number.isFinite(new Date(timestampMs).getTime())
  ) {
    return null;
  }

  return timestampMs;
}

function getConfiguredTimestampSkewMs(
  name: string,
  defaultValue: number,
): number {
  const rawValue = process.env[name];
  if (rawValue === undefined || rawValue.trim() === "") return defaultValue;

  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer in milliseconds`);
  }

  return value;
}

export function getTelemetryTimestampSkewWindow() {
  return {
    maxPastSkewMs: getConfiguredTimestampSkewMs(
      "TELEMETRY_TIMESTAMP_MAX_PAST_SKEW_MS",
      DEFAULT_TELEMETRY_MAX_PAST_SKEW_MS,
    ),
    maxFutureSkewMs: getConfiguredTimestampSkewMs(
      "TELEMETRY_TIMESTAMP_MAX_FUTURE_SKEW_MS",
      DEFAULT_TELEMETRY_MAX_FUTURE_SKEW_MS,
    ),
  };
}

const telemetryTimestampSchema = z.union([
  z
    .number()
    .int()
    .positive("timestamp must be a positive integer epoch in milliseconds")
    .refine((value) => parseTelemetryTimestampMs(value) !== null, {
      message: "timestamp must be a valid epoch-millisecond value",
    }),
  z
    .string()
    .min(1)
    .refine((value) => parseTelemetryTimestampMs(value) !== null, {
      message: "timestamp must be a valid date string",
    }),
  z.date().refine((value) => parseTelemetryTimestampMs(value) !== null, {
    message: "timestamp must be a valid date",
  }),
]);

export const telemetryReadingSchema = z
  .object({
    venueId: z.string().min(1, "venueId is required"),
    roomId: z.string().min(1).optional(),
    sensorId: z.string().min(1).optional(),
    type: z.string().min(1).optional(),
    value: z.number().optional(),
    decibels: z.number().min(0, "decibels must be non-negative").optional(),
    peakDecibels: z
      .number()
      .min(0, "peakDecibels must be non-negative")
      .optional(),
    timestamp: telemetryTimestampSchema.optional(),
    recordedAt: telemetryTimestampSchema.optional(),
  })
  .refine((data) => data.value !== undefined || data.decibels !== undefined, {
    message: "Either value or decibels must be specified",
  });

export const telemetryBatchSchema = z
  .array(telemetryReadingSchema)
  .min(MIN_TELEMETRY_BATCH_SIZE, "readings array cannot be empty")
  .max(MAX_TELEMETRY_BATCH_SIZE, "readings array cannot exceed 100 items");

/**
 * Validates telemetry records in parallel using Zod schema array parser.
 */
export async function validateTelemetryBatchParallel(readings: unknown[]) {
  if (!Array.isArray(readings)) {
    throw new Error("readings must be an array");
  }
  if (readings.length === 0) {
    throw new Error("readings array cannot be empty");
  }
  if (readings.length > 100) {
    throw new Error("readings array cannot exceed 100 items");
  }

  return Promise.all(
    readings.map(async (item, index) => {
      const result = await telemetryReadingSchema.safeParseAsync(item);
      return { index, result };
    }),
  );
}

/**
 * Validates gateway API token authentication. Fails closed.
 *
 * The expected token is the first non-empty of `GATEWAY_API_TOKEN`,
 * `TELEMETRY_GATEWAY_TOKEN`, `WORKER_SECRET`. The caller's token is read from
 * `Authorization: Bearer`, then `x-gateway-token`, then `x-api-key`.
 *
 * - Token configured: the caller must send a matching token (constant-time
 *   comparison after a length check). Missing or wrong returns `false`.
 * - No token configured, `NODE_ENV=production`: always `false`.
 * - No token configured, any other env: `false` if the caller sent a token
 *   (it is never accepted without a configured secret). With no token sent,
 *   returns `true` only for `NODE_ENV=development` or `test`.
 *
 * See docs/api/TELEMETRY_GATEWAY_AUTH.md for the full decision table.
 */
function extractPresentedGatewayToken(req: NextRequest): string | null {
  const authHeader = req.headers.get("authorization");
  const customHeader =
    req.headers.get("x-gateway-token") || req.headers.get("x-api-key");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : authHeader?.startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : null;
  return bearerToken || customHeader;
}

export function verifyGatewayToken(req: NextRequest): boolean {
  const configuredToken =
    process.env.GATEWAY_API_TOKEN ||
    process.env.TELEMETRY_GATEWAY_TOKEN ||
    process.env.WORKER_SECRET;

  const provided = extractPresentedGatewayToken(req);

  // If gateway token is configured in environment, require and validate it
  if (configuredToken) {
    if (!provided) return false;
    try {
      const bufA = Buffer.from(provided);
      const bufB = Buffer.from(configuredToken);
      return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
    } catch {
      return false;
    }
  }

  // When no gateway token is configured:
  // In production, always fail closed
  if (process.env.NODE_ENV === "production") {
    return false;
  }

  // In non-production, if a token was provided, it must not be accepted blindly without configured credentials
  if (provided !== null && provided !== undefined) {
    return false;
  }

  // Explicit non-production bypass only in development or test when no token headers were sent
  return (
    process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test"
  );
}

/**
 * POST /api/telemetry/batch
 * Bulk telemetry ingestion pipeline with batch insert transactions,
 * parallel Zod validation, gateway API token authentication, and IP rate limiting.
 *
 * Authentication is fail-closed and runs before rate limiting, body parsing
 * and any database access:
 * - `503` when no gateway secret is configured and `NODE_ENV=production`.
 * - `401` when the token is missing or wrong, or when a token is sent but no
 *   secret is configured.
 *
 * See docs/api/TELEMETRY_GATEWAY_AUTH.md before changing this order.
 */
export async function POST(req: NextRequest) {
  try {
    const configuredToken =
      process.env.GATEWAY_API_TOKEN ||
      process.env.TELEMETRY_GATEWAY_TOKEN ||
      process.env.WORKER_SECRET;

    const presentedToken = extractPresentedGatewayToken(req);
    const gatewayAuth = presentedToken
      ? defaultGatewayRegistry.authenticateToken(presentedToken)
      : { authenticated: false };

    if (
      !configuredToken &&
      !defaultGatewayRegistry.hasEnrolledGateways() &&
      process.env.NODE_ENV === "production"
    ) {
      return NextResponse.json(
        {
          error:
            "Service Unavailable: Telemetry gateway credentials not configured",
        },
        { status: 503 },
      );
    }

    // 1. Gateway API Token Authentication (per-gateway credential first, then shared-token fallback)
    if (!gatewayAuth.authenticated && !verifyGatewayToken(req)) {
      return NextResponse.json(
        { error: "Unauthorized: Invalid or missing gateway API token" },
        { status: 401 },
      );
    }

    // 2. IP Rate Limiting (60 requests / minute)
    const ip = getClientIp(req);
    const rateLimitKey = `telemetry:batch:${ip}`;

    const allowed = await rateLimit(rateLimitKey, 60, 60_000);
    const rateLimitInfo = typeof getRateLimitInfo === "function"
      ? await getRateLimitInfo(rateLimitKey, 60, 60_000)
      : null;
    const rlRemaining = String(rateLimitInfo?.remaining ?? (allowed ? 59 : 0));
    const rlReset = String(
      rateLimitInfo
        ? Math.ceil(rateLimitInfo.resetTime / 1000)
        : Math.ceil((Date.now() + 60_000) / 1000),
    );

    if (!allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please retry later." },
        {
          status: 429,
          headers: {
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": rlReset,
          },
        },
      );
    }

    // 3. Parse JSON Body
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON payload" },
        { status: 400 },
      );
    }

    // 4. Validate Batch Size (up to 100 readings per payload)
    const rawReadings = Array.isArray(body)
      ? body
      : (body as any)?.readings ||
        (body as any)?.sensorReadings ||
        (body as any)?.data;

    if (!Array.isArray(rawReadings)) {
      return NextResponse.json(
        { error: "Validation failed", details: "readings must be an array" },
        { status: 400 },
      );
    }

    if (rawReadings.length === 0) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: "readings array cannot be empty",
        },
        { status: 400 },
      );
    }

    if (rawReadings.length > MAX_TELEMETRY_BATCH_SIZE) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: `readings array cannot exceed ${MAX_TELEMETRY_BATCH_SIZE} items`,
        },
        { status: 400 },
      );
    }

    // 5. Parallel Zod Schema Array Parsing
    const validationResults = await validateTelemetryBatchParallel(rawReadings);

    const validationErrors: Array<{ index: number; errors: any }> = [];
    const validRecords: Array<{
      venueId: string;
      roomId: string;
      sensorId: string;
      type: string;
      value: number;
      recordedAt: Date;
    }> = [];
    const timestampSkewWindow = getTelemetryTimestampSkewWindow();
    const nowMs = Date.now();
    const earliestAllowedTimestampMs =
      nowMs - timestampSkewWindow.maxPastSkewMs;
    const latestAllowedTimestampMs =
      nowMs + timestampSkewWindow.maxFutureSkewMs;

    if (
      !Number.isFinite(new Date(earliestAllowedTimestampMs).getTime()) ||
      !Number.isFinite(new Date(latestAllowedTimestampMs).getTime())
    ) {
      throw new Error("Telemetry timestamp skew window exceeds the Date range");
    }

    for (const { index, result } of validationResults) {
      if (!result.success) {
        validationErrors.push({
          index,
          errors: result.error.flatten(),
        });
      } else {
        const d = result.data;
        const val = d.value !== undefined ? d.value : d.decibels!;
        const timestampInput = d.recordedAt ?? d.timestamp;

        // Validate raw timestamp value against absolute bounds before parsing
        if (timestampInput !== undefined) {
          const tsCheck = isValidTimestampValue(timestampInput);
          if (!tsCheck.valid) {
            const timestampField =
              d.recordedAt !== undefined ? "recordedAt" : "timestamp";
            validationErrors.push({
              index,
              errors: {
                formErrors: [],
                fieldErrors: {
                  [timestampField]: ["Timestamp is out of supported range"],
                },
              },
            });
            continue;
          }
        }

        const parsedTimestampMs =
          timestampInput === undefined
            ? nowMs
            : parseTelemetryTimestampMs(timestampInput);

        if (parsedTimestampMs === null) {
          const timestampField =
            d.recordedAt !== undefined ? "recordedAt" : "timestamp";
          validationErrors.push({
            index,
            errors: {
              formErrors: [],
              fieldErrors: {
                [timestampField]: ["Timestamp is invalid"],
              },
            },
          });
          continue;
        }

        const recAt = new Date(parsedTimestampMs);
        const sensor =
          d.sensorId || `sensor-${d.venueId}-${d.type || "noise"}-${index}`;

        validRecords.push({
          venueId: d.venueId,
          roomId: d.roomId || "main",
          sensorId: sensor,
          type: d.type || (d.decibels !== undefined ? "noise" : "sensor"),
          value: Number(val),
          recordedAt: recAt,
        });
      }
    }

    if (validationErrors.length > 0) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationErrors,
        },
        { status: 400 },
      );
    }

    if (gatewayAuth.authenticated && gatewayAuth.gatewayId) {
      const unauthorizedReading = validRecords.find(
        (rec) =>
          !defaultGatewayRegistry.isVenueAuthorized(
            gatewayAuth.gatewayId!,
            rec.venueId,
          ),
      );
      if (unauthorizedReading) {
        return NextResponse.json(
          {
            error:
              "Forbidden: Gateway credential is not authorized for target venue",
          },
          { status: 403 },
        );
      }
    }

    // 6. Execute Single prisma.venueTelemetry.createMany({ data: [...] }) Batch Call
    let result: { count: number } | null = null;

    if ((prisma as any).venueTelemetry?.createMany) {
      result = await (prisma as any).venueTelemetry.createMany({
        data: validRecords,
        skipDuplicates: true,
      });
    } else if ((prisma as any).noiseReading?.createMany) {
      // Compatibility fallback for legacy noiseReading mock
      result = await (prisma as any).noiseReading.createMany({
        data: validRecords.map((r) => ({
          venueId: r.venueId,
          decibels: r.value,
          peakDecibels: r.value,
          timestamp: r.recordedAt,
        })),
      });
    } else {
      result = await (prisma as any).venueTelemetry.createMany({
        data: validRecords,
        skipDuplicates: true,
      });
    }

    return NextResponse.json(
      {
        success: true,
        count: result?.count ?? validRecords.length,
      },
      {
        status: 201,
        headers: {
          "X-RateLimit-Remaining": rlRemaining,
          "X-RateLimit-Reset": rlReset,
        },
      },
    );
  } catch (error: any) {
    console.error("[telemetry/batch] Batch processing failed:", error);
    return NextResponse.json(
      { error: "Failed to persist telemetry readings" },
      { status: 500 },
    );
  }
}
