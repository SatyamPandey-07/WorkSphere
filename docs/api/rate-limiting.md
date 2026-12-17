# Rate Limiting Architecture and Route Guide

This guide explains how WorkSphere limits API traffic, which limit applies to which route group, what happens when Upstash Redis is unavailable, and how to add a limit to a new route handler. It is written for contributors building API routes. For client-side retry code in TypeScript and Python, see [API Rate Limiting](./RATE_LIMITING.md).

> **Where the middleware lives.** There is no `src/middleware.ts`. `src/proxy.ts` calls `runMiddlewarePipeline` from `src/lib/middleware/chain.ts`, and the first handler in that chain is `rateLimitMiddleware` in `src/lib/middleware/handlers/rateLimitHandler.ts`.

## 1. Two layers of limits

| Layer             | Where                 | Applies to                                    | Algorithm                                                       |
| :---------------- | :-------------------- | :-------------------------------------------- | :-------------------------------------------------------------- |
| **Middleware**    | `rateLimitHandler.ts` | Matching `/api/*` paths, before auth and CSRF | Sliding window (sensitive routes) or token bucket (route tiers) |
| **Route handler** | The route file itself | Only that route                               | Sliding window via `rateLimit()` or `checkTieredRateLimit()`    |

Both layers can apply to one request. For example, `POST /api/telemetry/batch` passes the 120 requests/minute telemetry tier in the middleware and then the handler's own `telemetry:batch:<ip>` limit of 60 requests/minute, so the stricter one decides.

## 2. Middleware request flow

```mermaid
flowchart TD
    A[Incoming /api request] --> B{OPTIONS preflight?}
    B -- yes --> Z[Skip rate limiting]
    B -- no --> C{Path matches a sensitive rule?<br/>/api/auth, /api/bookings, /api/pay}
    C -- yes --> D[Sliding window check<br/>strict-auth / strict-bookings / strict-pay]
    C -- no --> E{matchRateTier path, method}
    E -- no tier --> Z
    E -- tier --> F[Token bucket check<br/>search / auth / mutations / telemetry]
    D --> G{Allowed?}
    F --> G
    G -- no --> H[429 + Retry-After + RateLimit headers]
    G -- yes --> I[Continue chain, then add RateLimit headers to the response]
```

Sensitive rules are checked first. A path that matches one never reaches the token-bucket tiers.

The identity being limited is the Clerk user ID when the caller is signed in, otherwise the client IP (`getClientIp`). Token-bucket identities are prefixed with the tier name (`search:<id>`), so all routes in one tier share one bucket per caller.

## 3. Limits by route group

### 3.1 Sensitive routes (sliding window, any HTTP method)

Defined in `SENSITIVE_RATE_LIMIT_RULES` (`src/lib/rateLimit/slidingWindowRateLimiter.ts`). Matching is by path prefix: `/api/auth` and `/api/auth/...` match, `/api/authors` does not.

| Group    | Path prefix     | Limit | Window | Redis key                                   |
| :------- | :-------------- | ----: | -----: | :------------------------------------------ |
| Auth     | `/api/auth`     |    30 |  1 min | `worksphere:ratelimit:strict-auth:<id>`     |
| Bookings | `/api/bookings` |    10 |  1 min | `worksphere:ratelimit:strict-bookings:<id>` |
| Payments | `/api/pay`      |     5 |  1 min | `worksphere:ratelimit:strict-pay:<id>`      |

### 3.2 Route tiers (token bucket)

Defined in `RATE_TIERS` and `matchRateTier` (`src/lib/rateLimit/config.ts`). Tiers are checked in this order, first match wins.

| Tier        | Matches                                                                                                                 | Limit | Window |
| :---------- | :---------------------------------------------------------------------------------------------------------------------- | ----: | -----: |
| `telemetry` | `/api/telemetry*`, or a path segment `telemetry`, `noise-metrics`, `wifi-prediction`, `wifiTelemetry`                   |   120 |  1 min |
| `mutations` | POST/PUT/PATCH/DELETE on paths under `/api/bookings`, `/api/reviews`, or containing `/reviews`, `/bookings`, `/booking` |    10 |  1 min |
| `auth`      | `/api/auth*`, `/api/csrf`, `/api/partykit/auth*`, `/api/user/verify-student`                                            |    30 |  1 min |
| `search`    | `/api/venues*`, `/api/map*`, `/api/search*`, `/api/location*`                                                           |    60 |  1 min |

Never limited by this middleware: `OPTIONS` requests, `/api/webhook`, `/api/webhooks`, `/api/webhooks/worker` and `/api/cron*`. Routes that match nothing above are not limited by the middleware; add a route-level limit (section 7) if they need one.

### 3.3 Quick reference by feature

| Feature              | Path example                             | Effective middleware limit |
| :------------------- | :--------------------------------------- | :------------------------- |
| Sign-in, sessions    | `/api/auth/*`                            | 30/min (strict-auth)       |
| Venue search and map | `/api/venues`, `/api/search`, `/api/map` | 60/min (search)            |
| Bookings             | `/api/bookings/*`                        | 10/min (strict-bookings)   |
| Reviews (writes)     | `POST /api/venues/:id/reviews`           | 10/min (mutations)         |
| Reviews (reads)      | `GET /api/venues/:id/reviews`            | 60/min (search)            |
| Payments             | `/api/pay/*`                             | 5/min (strict-pay)         |
| Telemetry            | `/api/telemetry/batch`                   | 120/min (telemetry)        |

## 4. User tiers for route-level limits

`TIER_CONFIGS` in `src/lib/rateLimit/config.ts` defines quotas that route handlers can opt into. The middleware does **not** apply them automatically; a route uses one only when it calls the tiered API.

| Tier            | Intended caller                          | Limit | Window |
| :-------------- | :--------------------------------------- | ----: | -----: |
| `anonymous`     | Signed-out, keyed by IP                  |    10 | 15 min |
| `authenticated` | Signed-in member, keyed by Clerk user ID |    60 | 15 min |
| `public`        | Public, caller-defined identity          |    60 |  1 min |
| `admin`         | Admin, caller-defined identity           |   120 |  1 min |
| `webhooks`      | Verified webhooks                        |  1000 |  1 min |

`checkTieredRateLimit` from `@/lib/rateLimit` chooses `authenticated` or `anonymous` for you. Admin and public quotas are not selected automatically, and the middleware has no admin-specific limit. Admin authorization is handled separately by the auth handler.

### 4.1 Algorithms

- **Sliding window log (Redis).** `rateLimit()` runs an atomic Lua script on `worksphere:ratelimit:<identifier>`: remove entries older than the window (`ZREMRANGEBYSCORE`), count (`ZCARD`), add one entry if under the limit (`ZADD`), and set a TTL (`PEXPIRE`). Because it runs as one script, concurrent requests cannot all pass on a stale count.
- **Sliding window (Upstash `Ratelimit`).** `checkTieredRateLimit` uses `Ratelimit.slidingWindow(limit, window)` with prefix `worksphere:ratelimit:<namespace>:<tier>`.
- **Token bucket.** Route tiers use a token bucket (`checkTokenBucketRateLimit`), keyed per tier and caller. The in-process fallback bucket refills continuously at `limit / windowSeconds` tokens per second.

## 5. Redis outage and in-memory fallback

```mermaid
sequenceDiagram
    participant C as Client
    participant M as rateLimitMiddleware
    participant R as Upstash Redis
    participant F as In-process token bucket

    C->>M: GET /api/venues
    M->>R: checkTokenBucketRateLimit (1500 ms timeout)
    alt Redis answers
        R-->>M: allowed / limit / remaining / reset
        M->>M: recordFallbackRecovery()
    else Timeout or recoverable error
        M->>M: recordFallbackActivation(reason, tier)
        M->>F: consume(identity, 1)
        F-->>M: allowed / limit / remaining / reset
    else Unrecognized error
        M-->>C: request allowed (fail open)
    end
    M-->>C: response with RateLimit headers, or 429
```

What the middleware does:

1. Each check races Redis against a timeout (`REDIS_TIMEOUT_MS`, 1500 ms).
2. On a timeout or a _recoverable_ error, it switches that request to an in-process `TokenBucketLimiter` (`tokenBucketFallback.ts`). Recoverable means HTTP 503, codes `ETIMEDOUT`, `ECONNREFUSED`, `ECONNRESET`, `EAI_AGAIN`, or a message containing `503`, `timeout`, `timed out`, `econnrefused`, `network` or `service unavailable`.
3. The fallback bucket has the same limit as the tier (`capacity = limit`, refill `limit / windowSeconds` per second, no burst allowance). It is kept per tier (`tier:<name>` or `sensitive:<namespace>`) and records activation and recovery metrics.
4. Any other exception **fails open**: the request is allowed so a rate-limit bug does not take the API down.

Library helpers (`rateLimit`, `checkTieredRateLimit`) behave similarly: with no `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, or when a Redis call throws, they use an in-memory sliding window.

**Limits of the fallback.** Memory is per server instance. With several instances or serverless invocations, each keeps its own counters, so the real limit can be up to the instance count times the configured limit, and counters reset on restart. The in-memory sliding window holds at most 10,000 keys with least-recently-used eviction and drops expired keys every 60 seconds. Treat the fallback as protection against runaway traffic during an outage, not as a precise quota.

## 6. Response headers and 429 payload

Middleware responses (allowed and rejected) carry:

| Header                                          | Value                                     |
| :---------------------------------------------- | :---------------------------------------- |
| `RateLimit-Limit` / `X-RateLimit-Limit`         | Allowance for the window                  |
| `RateLimit-Remaining` / `X-RateLimit-Remaining` | Requests left (0 on a 429)                |
| `RateLimit-Reset`                               | Seconds until the limit resets            |
| `X-RateLimit-Reset`                             | Reset time as a Unix timestamp in seconds |
| `Retry-After`                                   | Seconds to wait; sent on 429 responses    |

The 429 body from the middleware:

```json
{
  "error": "Too many requests. Please slow down and try again.",
  "retryAfter": 12,
  "limit": 60,
  "remaining": 0,
  "reset": 1767225612
}
```

| Field        | Type    | Meaning                                           |
| :----------- | :------ | :------------------------------------------------ |
| `error`      | string  | Human-readable message                            |
| `retryAfter` | integer | Seconds to wait, at least 1                       |
| `limit`      | integer | Allowance for the window                          |
| `remaining`  | integer | Always 0 on a rejection                           |
| `reset`      | integer | Unix time in **seconds** when the window frees up |

**Route-level responses differ.** `createRateLimitResponse(result)` returns the same fields with the message `"Too many requests. Please try again later."`. For a `checkTieredRateLimit` result, `reset` is in epoch **milliseconds** and the `X-RateLimit-Reset` header carries that same millisecond value, unlike the middleware's seconds. Clients should rely on `Retry-After` rather than `reset`.

## 7. Adding a limit to a new route

### 7.1 Simple per-IP limit

```ts
import { NextRequest, NextResponse } from "next/server";
import { rateLimit, getClientIp } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);

  // 20 requests per minute per IP, separate from other routes by prefix
  if (!(await rateLimit(`my-route:${ip}`, 20, 60_000))) {
    return NextResponse.json(
      { error: "Too many requests. Please retry later." },
      { status: 429 },
    );
  }

  return NextResponse.json({ ok: true });
}
```

`rateLimit` returns `true` when the request is allowed and counted. It does not throw for rate-limit reasons. Always prefix the identifier with the route name so limits do not collide.

### 7.2 Tiered limit with headers

```ts
import { NextResponse } from "next/server";
import {
  checkTieredRateLimit,
  createRateLimitResponse,
  applyRateLimitHeaders,
} from "@/lib/rateLimit";

export async function POST(req: Request) {
  const result = await checkTieredRateLimit(req, { namespace: "ai-chat" });
  if (!result.allowed) return createRateLimitResponse(result);

  const response = NextResponse.json({ ok: true });
  return applyRateLimitHeaders(response, result);
}
```

Signed-in callers get the `authenticated` quota keyed by user ID; everyone else gets `anonymous` keyed by IP. Use a distinct `namespace` per feature.

### 7.3 Choosing where the limit belongs

- A new route under an existing prefix (for example `/api/venues/...`) is already covered by the middleware. Add a route-level limit only if it needs to be stricter.
- A route outside every matched prefix has no middleware limit. Add one in the handler, or extend `matchRateTier` and `RATE_TIERS` and update this guide.
- Webhooks and cron endpoints are exempt from the middleware, so authenticate them and apply a handler-level limit if they are exposed.

## 8. Client retry guidance

- Honor `Retry-After` when present; it is authoritative.
- Add random jitter, cap the number of retries, and never retry in a tight loop.
- Retry only safe or idempotent requests. Use an idempotency key for state-changing calls.
- Back off per route group, because a 429 on `/api/pay` says nothing about `/api/venues`.

Full examples: [API Rate Limiting](./RATE_LIMITING.md).

## 9. Checklist for changes

- Changing a limit? Edit the source (`config.ts` or `slidingWindowRateLimiter.ts`) and update sections 3 and 4 here.
- Adding a sensitive prefix? Remember it bypasses the token-bucket tiers.
- Check `matchRateTier` with a test for the new path and method.
- Run `npx jest src/__tests__/api/rateLimitingDocs.test.ts`. It checks selected limits, path matching, response fields and fallback behavior against the code. It does not read this guide, so update the guide by hand when you change a limit.

## 10. Source map

| File                                              | Purpose                                             |
| :------------------------------------------------ | :-------------------------------------------------- |
| `src/proxy.ts`, `src/lib/middleware/chain.ts`     | Entry point and handler order                       |
| `src/lib/middleware/handlers/rateLimitHandler.ts` | Middleware logic, timeout, fallback, 429            |
| `src/lib/rateLimit/config.ts`                     | `RATE_TIERS`, `TIER_CONFIGS`, `matchRateTier`       |
| `src/lib/rateLimit/slidingWindowRateLimiter.ts`   | Sensitive rules and 429 helper                      |
| `src/lib/rateLimit/tokenBucketFallback.ts`        | In-process fallback limiter and metrics             |
| `src/lib/rateLimit.ts`                            | `rateLimit`, `checkTieredRateLimit`, header helpers |
