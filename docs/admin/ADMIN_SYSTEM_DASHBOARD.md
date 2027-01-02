# Admin System Dashboard

This guide documents the System Health page at `/admin/system`: who can open it, what each panel shows and where the numbers come from, how the Redis and database health indicators work, and which API routes sit behind it. It also covers the server actions in `src/app/admin/actions.ts`, which are often confused with this page.

Verified against `main` at commit `82ff2d4`.

| Source file                                     | Role                                                       |
| :---------------------------------------------- | :--------------------------------------------------------- |
| `src/app/admin/system/page.tsx`                 | Server component. Checks admin access, renders the client. |
| `src/app/admin/system/AdminSystemDashboard.tsx` | Client component. Fetches data and draws every panel.      |
| `src/app/admin/actions.ts`                      | Moderation server actions for `/admin/feedback`.           |

## 1. Required admin role

### 1.1 Page access

`page.tsx` calls `getAdminUser()` from `src/lib/admin.ts` and redirects to `/` when it returns `null`. A signed-out visitor and a signed-in non-admin get the same redirect.

`getAdminUser()` accepts a signed-in Clerk user when either check passes:

1. **Email allowlist.** The user has a **verified** email address that appears in `ADMIN_EMAILS` (comma separated, case-insensitive). If `ADMIN_EMAILS` is empty or unset, `ADMIN_EMAIL` is read instead. Unverified addresses never match, because anyone can attach an unverified address to their own profile.
2. **Clerk role.** The user's `privateMetadata.role`, or `publicMetadata.role` when no private role is a string, equals `admin`, `super_admin` or `superadmin` (case-insensitive). A private role always wins when present, so a private role of `member` blocks a public role of `admin`.

### 1.2 API access

Every route behind the page calls the same `getAdminUser()` and answers `403` with `{ "error": "Admin access required" }` when it fails. There is no separate API token for the dashboard. A few routes also accept the cron secret (see section 5).

### 1.3 Two different admin checks

`src/app/admin/actions.ts` does not use `getAdminUser()`. Its `verifyAdmin()` helper requires a Clerk session and then a database user with `User.isAdmin === true`. It throws `Unauthorized` without a session and `Forbidden: Admins only` otherwise.

This means a user who is an admin only by email allowlist or Clerk role can open `/admin/system` but will be refused by the moderation actions unless their database `User` row also has `isAdmin` set.

## 2. Panels

All data loads client-side when the page opens, when the range changes and when the refresh button is pressed. Each load calls `/api/admin/system?range=...`, `/api/health` and `/api/admin/system/partitions` together. If a newer request starts before an older one finishes, the older result is ignored.

### 2.1 Range selector

`7 days`, `30 days` and `90 days`. The default is 30 days. On the server, any `range` value other than `7d` or `90d` is treated as `30d`.

### 2.2 Metric cards

| Card               | Value                                            | Detail line                                     | Source                           |
| :----------------- | :----------------------------------------------- | :---------------------------------------------- | :------------------------------- |
| Search queries     | count of `search_performed` events               | "in selected window"                            | analytics event log              |
| Venue clicks       | count of `venue_viewed` events                   | "venue detail views"                            | analytics event log              |
| Reviews            | count of venue ratings created in the window     | "submitted in window"                           | `venueRating` table              |
| Agent latency      | average `durationMs` of `agent_completed` events | `p95` of the same events                        | analytics event log              |
| DB query latency   | average query time                               | share of queries at or above the slow threshold | database telemetry (section 3.2) |
| Redis ping latency | `redisMs` from `/api/health`                     | "round-trip ping duration", plus a status badge | health endpoint (section 3.1)    |

Durations under one second show as milliseconds and longer ones as seconds with one decimal. Counts before the first load show `—`. The event-based cards only see events still held in the analytics store (an in-memory queue, plus a recent-events list when Redis is configured), so long ranges can undercount.

### 2.3 Other panels

| Panel                   | What it shows                                                                                                                                    |
| :---------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| Web Vitals widget       | Core Web Vitals for the selected range. See [ADMIN_VITALS_SPEC.md](../api/ADMIN_VITALS_SPEC.md) and [web-vitals.md](../telemetry/web-vitals.md). |
| Route latency heatmap   | Per-route latency buckets, opened on a 1-hour window. See [ROUTE_LATENCY_HEATMAP.md](./ROUTE_LATENCY_HEATMAP.md).                                |
| Usage volume            | Daily searches, venue clicks and reviews as an area chart.                                                                                       |
| AI agent execution time | Daily average and p95 agent latency as lines.                                                                                                    |
| DB latency by model     | Average latency per Prisma model, the eight slowest, as horizontal bars.                                                                         |
| Agent breakdown         | Table of runs, average and p95 per agent, sorted by run count. Hidden when there are no runs.                                                    |
| Partition manager       | Telemetry partitions with archive and delete actions (section 4).                                                                                |
| Gateway auth registry   | Gateway credentials for telemetry ingestion. See [gateway-auth-registry.md](../telemetry/gateway-auth-registry.md).                              |

Agent and usage numbers use the daily buckets for the selected range. The p95 is the value at the 95th percentile position of the sorted durations in that bucket, not an interpolated figure.

## 3. Health indicators

### 3.1 Redis

The Redis card reads `latency.redisMs` from `GET /api/health` (see [HEALTH_ENDPOINT.md](../api/HEALTH_ENDPOINT.md)). The card shows `—` unless the value is a number of 0 or more. When Redis is not configured the health endpoint reports `0`, so the card reads `0 ms`.

The badge next to it is `RedisLatencyStatusBadge`. Its tiers are:

| Tier       | Condition                                     |
| :--------- | :-------------------------------------------- |
| `healthy`  | 0 ms up to, but not including, 50 ms          |
| `degraded` | 50 ms up to, but not including, 250 ms        |
| `offline`  | 250 ms or more, a negative value, or no value |

Props, copy-diagnostics behavior and accessibility labels are in [REDIS_LATENCY_STATUS_BADGE.md](./REDIS_LATENCY_STATUS_BADGE.md). How the ping is measured is in [REDIS_PING_LATENCY_DIAGNOSTICS.md](./REDIS_PING_LATENCY_DIAGNOSTICS.md).

### 3.2 Database

The DB card and the per-model chart come from `getDbLatencyStats()` in `src/lib/telemetry/collectors/dbCollector.ts`.

- A query is **slow** at 200 ms or more. The card's detail line is the percentage of queries at or above that threshold.
- Each model keeps at most 200 recent samples, and the collector keeps at most 1,000 samples overall. Averages and p95 describe those samples. Totals of queries and slow queries are exact counters.
- When Redis is configured, the stats are read from shared Redis keys, with a 1.5 second timeout per read. If Redis is not configured or the read fails, the page falls back to samples held in the current server process.
- The footer note on the page says the stats are per instance and reset on restart. That is accurate for the in-process fallback. With Redis, the counters persist across restarts and are shared by instances.

`/api/health` also returns `latency.databaseMs` (a `SELECT 1` round trip, `-1` on failure). The dashboard loads it but does not display it.

## 4. Partition manager

The panel lists telemetry partitions with archive and delete actions. Those actions call `POST /api/admin/system/partitions/archive` and `POST /api/admin/system/partitions/delete`, which require the admin check from section 1.1 and a `partitions` array in the body. Delete asks the operator to type a confirmation in a modal first.

Related read-only routes, not called by the dashboard itself, are `GET /api/admin/system/partitions/audit` and `GET /api/admin/system/partitions/export`.

## 5. API routes

| Route                                             | Method | Auth                              | Notes                                                                                                                            |
| :------------------------------------------------ | :----- | :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/system`                               | `GET`  | admin                             | `?range=7d\|30d\|90d`. Adds `redisHealth`. `no-store`. `403` or `500` on error.                                                  |
| `/api/admin/system/export`                        | `GET`  | admin                             | System vitals CSV for `?range=`. `?type=weekly` (venue analytics CSV) also accepts `Authorization: Bearer <CRON_SECRET>`.        |
| `/api/admin/system/export`                        | `POST` | admin or `CRON_SECRET` bearer     | Runs the weekly venue analytics job and can email a report.                                                                      |
| `/api/admin/system/diagnostics`                   | `GET`  | admin                             | Downloads the diagnostics JSON (section 6).                                                                                      |
| `/api/admin/system/diagnostics`                   | `POST` | admin                             | Stores a coarse WebGPU capability report. See [WEBGPU_CAPABILITY_DIAGNOSTICS.md](../telemetry/WEBGPU_CAPABILITY_DIAGNOSTICS.md). |
| `/api/admin/system/partitions`                    | `POST` | `CRON_SECRET` bearer only (`401`) | Scheduled job that creates upcoming weekly partitions and drops expired ones.                                                    |
| `/api/admin/system/partitions/archive`, `/delete` | `POST` | admin                             | Bulk partition actions from the panel.                                                                                           |
| `/api/admin/system/partitions/audit`, `/export`   | `GET`  | admin                             | Read-only partition reports.                                                                                                     |
| `/api/admin/system/latency-heatmap`               | `GET`  | admin                             | Feeds the route latency heatmap.                                                                                                 |

## 6. Exports

**Export CSV** downloads `worksphere-system-vitals-<range>-<date>.csv` for the selected range.

**Download Diagnostics** downloads `worksphere-diagnostics-<date>.json`. The report always uses the 30-day metrics, whatever range is selected, and contains the exporting admin's ID, the Node version and platform, the system metrics and a WebGPU capability summary. Before it is sent, the payload is sanitized:

- email addresses in strings become `[REDACTED_EMAIL]`
- `Bearer <token>` values become `Bearer [REDACTED_TOKEN]`
- any property whose name contains `password`, `secret`, `apikey`, `token` or `credential` (any case) has its value replaced with `[REDACTED]`

Each export writes an `[AUDIT]` line to the server log. It is not stored in the `AdminAuditLog` table.

## 7. Moderation actions (`src/app/admin/actions.ts`)

These actions belong to the moderation queue at `/admin/feedback`, not to the system page. The System Health dashboard has no feature-flag controls. The "flags" in `actions.ts` are user reports (`FlaggedItem`) against venues and reviews.

| Action                      | Effect                                                                                           | Audit entry                                                 |
| :-------------------------- | :----------------------------------------------------------------------------------------------- | :---------------------------------------------------------- |
| `getPendingFlags()`         | Returns pending flags with reporter name and email, plus details of the flagged venue or review. | none                                                        |
| `dismissFlag(flagId)`       | Sets the flag to `DISMISSED`. The venue or review stays.                                         | `DISMISS_FLAG`                                              |
| `deleteFlaggedItem(flagId)` | In one transaction: deletes the flagged venue or review, sets the flag to `RESOLVED`.            | `DELETE_VENUE` or `DELETE_REVIEW`, with the deleted item ID |

All three call `verifyAdmin()` first (section 1.3). The state machine and field details are in [VENUE_FLAGGING.md](../api/VENUE_FLAGGING.md).

## 8. Current behavior to be aware of

These describe the code as of the commit above. Check the source before relying on them after later changes.

- **Redis badge value.** The dashboard passes the health value to `RedisLatencyStatusBadge` as `latencyMs`, but the component's prop is `pingMs`. As written, the badge receives no value and shows the `offline` tier. The Redis card beside it reads the same data correctly, so trust the card's number when the two disagree.
- **Partition list.** The dashboard loads the partition panel with `GET /api/admin/system/partitions`. That route file defines only `POST` (the scheduled maintenance job), and Next.js answers an undefined method with `405`. The dashboard ignores the failure, so the panel starts with no partitions. The archive and delete routes are separate and unaffected.

## 9. Configuration

| Variable                                             | Used for                                                    |
| :--------------------------------------------------- | :---------------------------------------------------------- |
| `ADMIN_EMAILS` (fallback `ADMIN_EMAIL`)              | Email allowlist for `getAdminUser()`                        |
| `CRON_SECRET`                                        | Bearer secret for the scheduled partition and export jobs   |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Redis health, shared DB latency stats, analytics event list |

## 10. Operator checklist

- [ ] The account has a verified allowlisted email or an `admin` role in Clerk metadata.
- [ ] For moderation, the account's database `User.isAdmin` is also true.
- [ ] `CRON_SECRET` is set wherever scheduled jobs run, and never sent from a browser.
- [ ] Redis credentials are set if you need DB latency stats shared across instances.
- [ ] Diagnostics files are handled as internal data even though they are sanitized.
