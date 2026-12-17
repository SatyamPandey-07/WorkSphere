# Application Version Resolution (`appVersion.ts`)

## 1. Overview

WorkSphere exposes the active release version through a single, deterministic helper in [`src/lib/appVersion.ts`](../src/lib/appVersion.ts) (`getAppVersion()` and `formatAppVersion()`). Two primary surfaces consume this value:

1. **Health Check Endpoint (`GET /api/health`)** in [`src/app/api/health/route.ts`](../src/app/api/health/route.ts) — returns `version: getAppVersion()` in its JSON status payload.
2. **Site Footer Version Badge** in [`src/components/site-footer.tsx`](../src/components/site-footer.tsx) — renders `getAppVersion()` in the global application footer.

---

## 2. `NEXT_PUBLIC_APP_VERSION` Resolution Priority & Fallback Order

`getAppVersion()` evaluates version sources in strict priority order, returning the first valid Semantic Versioning (SemVer) string normalized with a lowercase `v` prefix:

| Priority | Source                                | Condition / Normalization                                                                                                                    | Fallback Behavior                                                          |
| :------: | :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- |
|  **1**   | `process.env.NEXT_PUBLIC_APP_VERSION` | Trimmed and passed to `formatAppVersion()`. In release CI/CD builds, this is populated from the Git release tag (e.g., `v2.4.0` or `2.4.0`). | If unset, whitespace-only, or invalid SemVer, falls through to Priority 2. |
|  **2**   | `package.json` (`version` field)      | Reads `packageJson.version` (e.g., `"0.1.0"` $\to$ `"v0.1.0"`) and validates via `formatAppVersion()`.                                       | If missing, empty, or invalid SemVer, falls through to Priority 3.         |
|  **3**   | Hardcoded safe default                | Returns `"v0.0.0"`.                                                                                                                          | Terminal fallback; guaranteed valid SemVer string.                         |

```mermaid
flowchart TD
    Start["getAppVersion()"] --> EnvCheck{"NEXT_PUBLIC_APP_VERSION<br/>non-empty after trim?"}
    EnvCheck -->|Yes| EnvFmt{"formatAppVersion(env)<br/>matches SemVer?"}
    EnvCheck -->|No| PkgFmt{"formatAppVersion(packageJson.version)<br/>matches SemVer?"}
    EnvFmt -->|Valid| ReturnEnv["Return v{normalized env}"]
    EnvFmt -->|Invalid| PkgFmt
    PkgFmt -->|Valid| ReturnPkg["Return v{normalized package.json}"]
    PkgFmt -->|Invalid / Missing| ReturnZero["Return 'v0.0.0'"]
```

---

## 3. SemVer Validation & Normalization (`formatAppVersion`)

`formatAppVersion(version)` enforces strict SemVer 2.0.0 validation before any value is surfaced to `/api/health` or the footer badge:

- Rejects non-string, empty, or whitespace-only inputs by returning `null`.
- Trims surrounding whitespace and strips any leading `v` or `V` prefix (`version.trim().replace(/^v/i, "")`).
- Validates against `SEMVER_PATTERN` (`MAJOR.MINOR.PATCH` with optional `-prerelease` and `+build` metadata, disallowing leading zeros on numeric core identifiers).
- Returns `` `v${normalized}` `` when valid, or `null` when invalid.

Examples:

- `" 1.2.3 "` $\to$ `"v1.2.3"`
- `"V2.0.0-beta.1"` $\to$ `"v2.0.0-beta.1"`
- `"not-a-version"` $\to$ `null` (triggers fallback)

---

## 4. Sample `/api/health` JSON Responses

### 4.1 Healthy Response (`HTTP 200 OK`)

When PostgreSQL and Redis checks succeed and `NEXT_PUBLIC_APP_VERSION=v2.4.0` is configured (or falling back to `package.json` `"0.1.0"` $\to$ `"v0.1.0"`):

```json
{
  "status": "healthy",
  "timestamp": "2026-12-03T06:30:00.000Z",
  "uptime": 1428.512,
  "latency": {
    "databaseMs": 4,
    "redisMs": 2,
    "totalMs": 7
  },
  "version": "v2.4.0"
}
```

### 4.2 With Diagnostics (`GET /api/health?includeDiagnostics=true`)

```json
{
  "status": "healthy",
  "timestamp": "2026-12-03T06:30:00.000Z",
  "uptime": 1428.512,
  "latency": {
    "databaseMs": 4,
    "redisMs": 2,
    "totalMs": 7
  },
  "version": "v0.1.0",
  "redis": {
    "pingMs": 2
  }
}
```

### 4.3 Degraded Response (`HTTP 503 Service Unavailable`)

If PostgreSQL or Redis fails, `/api/health` returns `503` with `"status": "degraded"` while still reporting the resolved `version`:

```json
{
  "status": "degraded",
  "timestamp": "2026-12-03T06:30:00.000Z",
  "uptime": 1428.512,
  "latency": {
    "databaseMs": -1,
    "redisMs": 2,
    "totalMs": 15
  },
  "version": "v0.0.0"
}
```

---

## 5. Relevant Tests

Unit tests covering `formatAppVersion()` and `getAppVersion()` fallback behavior live in [`src/__tests__/lib/appVersion.test.ts`](../src/__tests__/lib/appVersion.test.ts).
