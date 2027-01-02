# Venue Telemetry Components, Batching and Privacy

This guide covers the React components in [`src/components/telemetry/`](../../src/components/telemetry/), the two ingestion endpoints behind the telemetry features, and what data does and does not leave the browser. It fills the gaps left by the endpoint references:

- Batch payload and auth: [telemetry-batch.md](../api/telemetry-batch.md), [TELEMETRY_GATEWAY_AUTH.md](../api/TELEMETRY_GATEWAY_AUTH.md) and section 12 of [telemetry.md](../api/telemetry.md).
- Core Web Vitals: [web-vitals.md](./web-vitals.md) and [CORE_WEB_VITALS_SPEC.md](./CORE_WEB_VITALS_SPEC.md).

## 1. What batches, and what does not

Two different things are called "telemetry" in this codebase, and only one of them batches.

| Pipeline              | Sender                                                                                          | Endpoint                     | Batching                                           |
| :-------------------- | :---------------------------------------------------------------------------------------------- | :--------------------------- | :------------------------------------------------- |
| Core Web Vitals (RUM) | The visitor's browser, via `startWebVitalsReporter` in `src/lib/telemetry/webVitalsReporter.ts` | `POST /api/telemetry/vitals` | None. One request per metric.                      |
| Venue sensor readings | A trusted gateway or worker holding a gateway token                                             | `POST /api/telemetry/batch`  | Up to 100 readings per request, inserted together. |

The components in `src/components/telemetry/` send nothing. They contain no `fetch`, timer or storage calls. They render values handed to them as props and compute a few derived numbers in the browser. Whoever mounts them decides where the numbers come from.

## 2. Components

All five files live in `src/components/telemetry/`. `index.ts` re-exports `WifiWidget`, `VenueTelemetryDashboard`, `NetworkQualityWidget` and `SpeedometerGauge`. `VenueTelemetryCard` is not re-exported, so import it from its own file.

### 2.1 `WifiWidget`

Shows a smoothed download speed with a tier badge, plus ping and jitter.

| Prop             | Type     | Default | Notes                                                    |
| :--------------- | :------- | :------ | :------------------------------------------------------- |
| `rawSpeedMbps`   | `number` | none    | Required. Negative or `NaN` is treated as `0`.           |
| `pingMs`         | `number` | `18`    | Negative or `NaN` is treated as `0`.                     |
| `jitterMs`       | `number` | `2`     | Negative or `NaN` is treated as `0`.                     |
| `venueName`      | `string` | none    | Optional label.                                          |
| `smoothingAlpha` | `number` | `0.25`  | Clamped to 0.1 to 0.4 by the smoother (see section 3.1). |
| `className`      | `string` | `""`    | Extra CSS classes.                                       |

`getSpeedTier(speedMbps)` is exported and maps the smoothed speed to a tier:

| Smoothed speed   | Tier         |
| :--------------- | :----------- |
| 100 Mbps or more | `Ultra Fast` |
| 40 to under 100  | `High Speed` |
| 15 to under 40   | `Moderate`   |
| under 15         | `Basic`      |

### 2.2 `NetworkQualityWidget`

Shows median round-trip time, jitter and packet loss over a rolling 60-second window, with a quality grade and a "download diagnostics" button.

| Prop                                                       | Type                                     | Default                            | Notes                                                                           |
| :--------------------------------------------------------- | :--------------------------------------- | :--------------------------------- | :------------------------------------------------------------------------------ |
| `samples`                                                  | `NetworkSample[]`                        | none                               | `{ timestamp, rttMs, lost? }`. `rttMs: null` or `lost: true` counts as a loss.  |
| `initialMedianRtt` / `initialJitter` / `initialPacketLoss` | `number`                                 | none                               | Used only when `samples` is empty or omitted.                                   |
| `venueId`, `venueName`                                     | `string`                                 | `venueName` is `"Workspace Venue"` | Copied into the downloaded diagnostics.                                         |
| `connectionType`                                           | `string`                                 | detected                           | Falls back to `navigator.connection.effectiveType`, then `type`, then `"wifi"`. |
| `onDownloadDiagnostics`                                    | `(data: NetworkDiagnosticsData) => void` | none                               | Called with the diagnostics object when the button is pressed.                  |
| `className`, `testId`                                      | `string`                                 | `""`, `"network-quality-widget"`   |                                                                                 |

Grades (first match wins):

| Grade       | Condition                                                |
| :---------- | :------------------------------------------------------- |
| `Poor`      | median RTT over 150 ms, or packet loss of 10% or more    |
| `Fair`      | median RTT over 80 ms, or packet loss of 3% or more      |
| `Excellent` | median RTT under 30 ms, jitter under 5 ms, loss under 1% |
| `Good`      | everything else                                          |

Jitter is the mean absolute difference between consecutive RTT samples. `calculateMedian`, `calculateJitter`, `calculatePacketLoss` and `getNetworkQualityGrade` are exported for reuse and testing.

**Placeholder data.** When no `samples` are passed, the widget builds 12 synthetic samples spaced 5 seconds apart from `initialMedianRtt` (default 22 ms) and `initialJitter` (default 2.5 ms). Those numbers are not measurements. Pass real `samples` in any screen that reports network quality to users.

**Diagnostics download.** The button builds a JSON file in the browser and saves it with `URL.createObjectURL`. Nothing is uploaded. The file contains the timestamp, connection type, `venueId`, `venueName`, the computed metrics, and the raw `samples` array. If you pass `onDownloadDiagnostics`, the same object is handed to your callback, and what happens next is your code's responsibility.

### 2.3 `SpeedometerGauge`

Decorative gauge. Props: `value`, `peak`, `ping`, `jitter` (numbers) and `sparklineData` (`number[]`), all required. The needle value is clamped to 0 to 100 Mbps. Colour: red under 10, amber from 10 to under 50, green from 50.

### 2.4 `VenueTelemetryCard`

Summarises a list of samples for one venue.

| Prop          | Type                                                     | Default | Notes                                                 |
| :------------ | :------------------------------------------------------- | :------ | :---------------------------------------------------- |
| `venueName`   | `string`                                                 | none    | Required.                                             |
| `samples`     | `readonly (VenueTelemetrySample \| null \| undefined)[]` | none    | `null` and `undefined` entries are skipped.           |
| `baselineKwh` | `number`                                                 | `1000`  | A non-positive or non-finite value falls back to `1`. |

A sample is `{ downloadMbps, uploadMbps, latencyMs, noiseDb, powerKw, timestampMs }`, each optional. Fields that are missing, negative or not finite are ignored for that metric. Averages are rounded to one decimal. With no usable samples the card shows "No telemetry samples recorded yet".

The acoustic badge comes from the average noise level: 50 dB or less is `Quiet Focus`, up to 68 dB is `Moderate Cafe`, above that is `Loud / Noisy`. Anomalies are flagged when:

- a latency reading is above `max(120 ms, 2 x average latency)` and there are at least two latency readings
- a noise reading is above 82 dB
- a power reading is above 1.6 x the mean and there are at least two power readings

### 2.5 `VenueTelemetryDashboard`

Composes `WifiWidget`, the noise monitor (`@/components/noise/NoiseMonitor`) and `NetworkQualityWidget`, with a toggle for noise alerts.

| Prop                                        | Default                   |
| :------------------------------------------ | :------------------------ |
| `venueId`, `venueName`                      | none, `"Workspace Venue"` |
| `rawSpeedMbps`, `pingMs`, `jitterMs`        | `85`, `15`, `2`           |
| `thresholdDb`                               | `75`                      |
| `initialAlertsEnabled`                      | `true`                    |
| `onAlertTriggered`, `onAlertsEnabledChange` | none                      |
| `className`                                 | `""`                      |

The speed, ping and jitter defaults are placeholders. The dashboard passes `pingMs` and `jitterMs` to `NetworkQualityWidget` as its `initial*` values, so without real props the network panel shows the synthetic samples described in section 2.2.

## 3. Shared helpers

### 3.1 `useSmoothTelemetry`

Used by `WifiWidget`. It combines an exponential moving average with outlier rejection (`src/lib/telemetry/detectors/emaDetector.ts`).

| Option           | Default | Limits                |
| :--------------- | :------ | :-------------------- |
| `alpha`          | `0.25`  | clamped to 0.1 to 0.4 |
| `windowSize`     | `10`    | at least 3            |
| `sigmaThreshold` | `3`     | at least 1            |

A new reading more than `sigmaThreshold` standard deviations from the mean of the history window is flagged as an outlier and does not update the average. Outlier checks need at least 3 readings of history. When the history has almost no spread, a reading is an outlier if it is more than `max(1, 0.5 x mean)` away from the mean. Non-numeric, `NaN` and infinite readings are ignored.

## 4. Ingestion endpoints

### 4.1 `POST /api/telemetry/batch` (gateways)

Authenticate with a gateway token. See [TELEMETRY_GATEWAY_AUTH.md](../api/TELEMETRY_GATEWAY_AUTH.md) for the token sources and the 503 and 401 rules.

**Body.** A JSON array of readings, or an object holding the array under `readings`, `sensorReadings` or `data`. Between 1 and 100 readings.

| Field                       | Type                         | Required | Notes                                                                            |
| :-------------------------- | :--------------------------- | :------- | :------------------------------------------------------------------------------- |
| `venueId`                   | `string`                     | Yes      | Non-empty.                                                                       |
| `value` or `decibels`       | `number`                     | One of   | `decibels` must be 0 or more. If both are sent, `value` is used.                 |
| `roomId`                    | `string`                     | No       | Stored as `"main"` when omitted.                                                 |
| `sensorId`                  | `string`                     | No       | Generated as `sensor-<venueId>-<type or noise>-<index>` when omitted.            |
| `type`                      | `string`                     | No       | Stored as `"noise"` when `decibels` was sent, otherwise `"sensor"`.              |
| `peakDecibels`              | `number`                     | No       | Accepted and validated (0 or more), not stored by the batch route.               |
| `recordedAt` or `timestamp` | epoch ms, ISO string or Date | No       | `recordedAt` wins. Defaults to the server time. Must fall between 2000 and 2100. |

Numeric timestamps are epoch milliseconds. Unix-seconds values from the current era are rejected rather than converted.

**Responses.**

| Status | Meaning                                                                                                                                                              |
| :----- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `201`  | `{ "success": true, "count": <rows inserted> }`. Duplicate rows are skipped.                                                                                         |
| `400`  | Invalid JSON, a non-array payload, an empty or oversized array, or per-reading validation errors with the reading `index`. Nothing is inserted if any reading fails. |
| `401`  | Missing or wrong gateway token.                                                                                                                                      |
| `403`  | The gateway credential is not authorised for one of the venues in the batch.                                                                                         |
| `429`  | Rate limit exceeded.                                                                                                                                                 |
| `500`  | Persistence failed.                                                                                                                                                  |
| `503`  | Production with no gateway credentials configured.                                                                                                                   |

Successful and rate-limited responses carry `X-RateLimit-Remaining` and `X-RateLimit-Reset` (epoch seconds).

### 4.2 `POST /api/telemetry/vitals` (browsers)

Sent by `sendWebVitalsPayload`. The route checks, in order: rate limit, `Content-Type: application/json`, body size, JSON syntax, a finite non-negative `value`, a positive `timestamp`, then the strict schema.

| Field            | Type     | Allowed values                                                                                                   |
| :--------------- | :------- | :--------------------------------------------------------------------------------------------------------------- |
| `name`           | `string` | `CLS`, `INP`, `LCP`, `FCP`, `TTFB`                                                                               |
| `value`          | `number` | 0 to 1,000,000,000, rounded to two decimals                                                                      |
| `rating`         | `string` | `good`, `needs-improvement`, `poor`                                                                              |
| `navigationType` | `string` | `navigate`, `reload`, `back-forward`, `back-forward-cache`, `prerender`, `restore`, `soft-navigation`, `unknown` |
| `deviceType`     | `string` | `mobile`, `tablet`, `desktop`, `unknown`                                                                         |
| `metricId`       | `string` | Optional, 1 to 128 characters                                                                                    |
| `timestamp`      | `number` | Positive integer, epoch milliseconds                                                                             |

The schema is `.strict()`, so any extra field fails validation with `400`. The response to an accepted metric is `202` with `{ "accepted": true }`. Other statuses: `413` for a body over 2048 bytes, `415` for the wrong content type, `429` with `Retry-After`, and `500`.

### 4.3 Rate limits

| Endpoint                     | Limit                   | Keyed by  | Mechanism                                                |
| :--------------------------- | :---------------------- | :-------- | :------------------------------------------------------- |
| `POST /api/telemetry/batch`  | 60 requests per minute  | client IP | Window limiter (`rateLimit`), key `telemetry:batch:<ip>` |
| `POST /api/telemetry/vitals` | 120 requests per minute | client IP | Token bucket, tier `RATE_TIERS.telemetry`                |

On the batch route, authentication runs before the rate limit, so unauthenticated callers do not consume the budget. Limits are shared across instances only when Upstash Redis is configured. Otherwise each server instance counts on its own (see the header comment in `src/lib/rateLimit.ts`).

## 5. Privacy

### 5.1 How it works: allowlists, not scrubbing

There is no step that searches payloads for personal data and masks it. Privacy rests on sending very little:

- The vitals payload is a fixed set of enumerated strings and numbers. The server rejects any other field, so an accidental email, URL or user ID cannot ride along.
- The vitals payload carries no user ID, page URL or user agent string, and `credentials: "omit"` keeps cookies off the request. Browsers still add standard HTTP headers such as `User-Agent`; the vitals route does not read or record them.
- The batch endpoint stores a venue ID, room ID, sensor ID, type, numeric value and timestamp. These describe a sensor in a venue, not a person.

If you add a field to either payload, you are adding a privacy decision. Update the schema, this document and the checklist below in the same change.

### 5.2 Browser side (Web Vitals)

- **Consent first.** Reporting starts only when `localStorage["worksphere-cookie-consent"]` is `"granted"`, or when `setWebVitalsConsent(true)` was called. It is checked again before every metric, so withdrawing consent stops reporting. Any storage error counts as no consent.
- **Sampling.** By default 20% of sessions report. The decision is made once per session and kept in `sessionStorage` (or in memory if storage is blocked). A rate outside 0 to 1 falls back to 0.2.
- **Coarse device class.** `deviceType` is derived from the window width only: under 768 px is `mobile`, under 1024 px is `tablet`, otherwise `desktop`.
- **Value hygiene.** Non-finite values are dropped and negative values are clamped to 0. Both are counted in the in-process diagnostics in `webVitalsDiagnostics.ts` (`clampedCount`, `droppedNonFiniteCount`).
- **Transport.** `navigator.sendBeacon` first, then `fetch` with `keepalive` and `credentials: "omit"`. Failures are swallowed so telemetry never breaks the page.

### 5.3 Server side

- **Vitals.** An accepted metric is recorded with `trackEvent("web_vital_reported", ...)`, which keeps it in an in-memory queue and, when Redis is configured, in Redis event counters and a recent-events list. The client IP is used for rate limiting and is not part of the recorded event.
- **Batch.** Readings are written with a single `createMany` call into the venue telemetry table. The client IP appears only in the rate-limit key.
- **Reads.** The venue telemetry read API applies a Laplace differential-privacy filter to hours with fewer than 10 samples. See section 5 of [telemetry.md](../api/telemetry.md).

### 5.4 Things the components do not protect

- The `NetworkQualityWidget` diagnostics file and `onDownloadDiagnostics` callback expose `venueId`, `venueName` and raw samples. Do not forward them to a third party without a reason and notice to the user.
- Props you pass to any widget are rendered as given. The components do not redact them.

### 5.5 Checklist before adding or changing telemetry

- [ ] Every field is on an allowlist (enum, bounded number or bounded string) and the schema rejects unknown fields.
- [ ] No user ID, email, name, IP address, full URL, query string or free text is in the payload.
- [ ] Browser-side reporting is gated on consent and sampled, and stops when consent is withdrawn.
- [ ] The request omits credentials and the server does not log request bodies.
- [ ] Numeric values are validated, bounded and rounded.
- [ ] The endpoint is rate limited and has a body size limit.
- [ ] Anything a user can export or download from a widget has been reviewed for personal data.
- [ ] This guide and the endpoint reference are updated.

## 6. Example payloads

The values below are illustrative.

### 6.1 Batch, direct array

```json
[
  {
    "venueId": "venue_123",
    "roomId": "quiet-room",
    "sensorId": "mic-01",
    "decibels": 47.5,
    "recordedAt": "2027-01-01T09:30:00Z"
  },
  {
    "venueId": "venue_123",
    "type": "latency",
    "value": 22,
    "timestamp": 1798795800000
  }
]
```

```bash
curl -X POST https://your-host/api/telemetry/batch \
  -H "Authorization: Bearer $GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d @readings.json
```

A successful call returns `201` with `{"success":true,"count":2}`.

### 6.2 Web Vitals

```json
{
  "name": "LCP",
  "value": 1840.25,
  "rating": "good",
  "navigationType": "navigate",
  "deviceType": "desktop",
  "metricId": "v4-1798795800000-1234567890123",
  "timestamp": 1798795800000
}
```

### 6.3 Network diagnostics download

```json
{
  "timestamp": "2027-01-01T09:30:00.000Z",
  "connectionType": "4g",
  "venueId": "venue_123",
  "venueName": "Workspace Venue",
  "telemetryMetrics": {
    "medianRttMs": 22,
    "jitterMs": 2.5,
    "packetLossPercentage": 0,
    "qualityGrade": "Excellent",
    "qualityLabel": "Excellent (<30ms, <5ms jitter)",
    "sampleCount": 12,
    "rollingWindowSeconds": 60,
    "samples": [{ "timestamp": 1798795795000, "rttMs": 22.4, "lost": false }]
  }
}
```

## 7. Source map

| Topic               | File                                         |
| :------------------ | :------------------------------------------- |
| Components          | `src/components/telemetry/*.tsx`             |
| Smoothing           | `src/lib/telemetry/detectors/emaDetector.ts` |
| Venue aggregation   | `src/lib/telemetry/venueTelemetryEngine.ts`  |
| Web Vitals reporter | `src/lib/telemetry/webVitalsReporter.ts`     |
| Web Vitals route    | `src/app/api/telemetry/vitals/route.ts`      |
| Batch route         | `src/app/api/telemetry/batch/route.ts`       |
| Rate limit tiers    | `src/lib/rateLimit/config.ts`                |
