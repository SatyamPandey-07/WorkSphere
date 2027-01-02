# `GET /api/health` Endpoint

`GET /api/health` reports whether the running WorkSphere server can reach its two
dependencies, the PostgreSQL database and Redis, and which release is deployed.
It is used by the release workflow and is suitable for uptime monitors and load
balancer probes.

- **Route handler:** [`src/app/api/health/route.ts`](../../src/app/api/health/route.ts)
- **Method:** `GET` only
- **Authentication:** none. The route does not call Clerk, so it can be probed
  without a session.
- **Related:** [Redis ping latency diagnostics](./REDIS_PING_LATENCY.md) covers
  the Redis measurement in more depth, and
  [App version resolution](../APP_VERSION_RESOLUTION.md) covers the `version`
  field.

## Quick start

```bash
curl -i http://localhost:3000/api/health
```

Healthy response:

```http
HTTP/1.1 200 OK
Content-Type: application/json
```

```json
{
  "status": "healthy",
  "timestamp": "2027-01-01T16:30:00.000Z",
  "uptime": 3605.42,
  "latency": {
    "databaseMs": 4,
    "redisMs": 12,
    "totalMs": 17
  },
  "version": "v1.0.0"
}
```

Degraded response (a dependency check failed):

```http
HTTP/1.1 503 Service Unavailable
Content-Type: application/json
```

```json
{
  "status": "degraded",
  "timestamp": "2027-01-01T16:30:00.000Z",
  "uptime": 3605.42,
  "latency": {
    "databaseMs": -1,
    "redisMs": 12,
    "totalMs": 5003
  },
  "version": "v1.0.0"
}
```

The values above are examples. Real latencies and uptime will differ.

## Status codes

| HTTP status | `status` field | Meaning                                                                   |
| :---------- | :------------- | :------------------------------------------------------------------------ |
| `200`       | `"healthy"`    | The database check and the Redis check both succeeded.                    |
| `503`       | `"degraded"`   | At least one of the two checks failed. The body still carries all fields. |

The route returns the JSON body with both codes, so a client can read
`latency` to see which dependency failed even on a `503`.

## Response fields

| Field                | Type           | Description                                                                                                                       |
| :------------------- | :------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| `status`             | string         | `"healthy"` or `"degraded"`.                                                                                                      |
| `timestamp`          | string         | Server time when the response was built, as an ISO 8601 UTC string.                                                               |
| `uptime`             | number         | Seconds the Node.js process has been running (`process.uptime()`), as a float.                                                    |
| `latency.databaseMs` | number         | Round-trip time in milliseconds of a `SELECT 1` query. `-1` when the query failed.                                                |
| `latency.redisMs`    | number         | Round-trip time in milliseconds of a Redis `PING`. `0` when Redis is not configured. `-1` when the ping failed.                   |
| `latency.totalMs`    | number         | Milliseconds spent building the whole response.                                                                                   |
| `version`            | string         | Running app version with a leading `v`. Taken from `NEXT_PUBLIC_APP_VERSION` when set and valid semver, otherwise `package.json`. |
| `redis.pingMs`       | number or null | Only present with `?includeDiagnostics=true` (see below).                                                                         |

## Dependency checks

### Database

The route runs `SELECT 1` through Prisma.

- Success: `databaseMs` is the elapsed time and the database counts as healthy.
- Failure: `databaseMs` stays `-1`, the error is logged on the server, and the
  response is `503` with `status: "degraded"`.

### Redis

The route calls the Redis ping helper in `src/lib/redis.ts`.

| Situation                                                            | `redisMs`  | Counts as healthy |
| :------------------------------------------------------------------- | :--------- | :---------------- |
| Ping succeeds                                                        | elapsed ms | yes               |
| Redis is not configured (`UPSTASH_REDIS_REST_URL` or `_TOKEN` unset) | `0`        | yes               |
| Ping throws                                                          | `-1`       | no                |

A deployment without Redis therefore still returns `200`. Use `redisMs: 0` to
tell "not configured" apart from a fast real ping when you need to.

## Optional diagnostics

Add `?includeDiagnostics=true` to include the most recent Redis ping latency
recorded by the server:

```bash
curl "http://localhost:3000/api/health?includeDiagnostics=true"
```

```json
{
  "status": "healthy",
  "timestamp": "2027-01-01T16:30:00.000Z",
  "uptime": 3605.42,
  "latency": { "databaseMs": 4, "redisMs": 12, "totalMs": 17 },
  "version": "v1.0.0",
  "redis": { "pingMs": 12 }
}
```

`redis.pingMs` is `null` when there is no valid recorded ping, for example when
Redis is not configured. Any other value of `includeDiagnostics` leaves the
field out.

## How CI and monitors use it

The release workflow (`.github/workflows/release-web.yml`) starts the compiled
app with `next start` and polls `/api/health` until it answers. It treats both
`200` and `503` as "the server is up", then checks that the body is valid JSON
and that `version` equals the release tag. So a `503` from missing
infrastructure in CI does not fail the startup check, but a missing or
mismatched `version` does.

For production monitoring, alert on any non-`200` status. The response has no
cache headers set by the route, so put a probe's own timeout in front of it
rather than relying on a cached answer. Because the route runs the database
query on every call, keep probe intervals modest.

## Example: scripted check

```bash
status=$(curl --silent --output /tmp/health.json --write-out "%{http_code}" \
  http://localhost:3000/api/health)

if [ "$status" != "200" ]; then
  echo "WorkSphere is degraded (HTTP $status)"
  cat /tmp/health.json
  exit 1
fi
```
