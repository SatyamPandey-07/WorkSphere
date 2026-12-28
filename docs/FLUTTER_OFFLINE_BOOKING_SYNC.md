# Flutter Offline Booking Draft Queue & Conflict Reconciliation

This document describes the Flutter offline booking queue, its runtime lifecycle, retry behavior, and the related server-side causal synchronization and DTN conflict-reconciliation paths. These are distinct synchronization paths: the Flutter reservation worker posts to `/api/bookings`, while the causal mutation endpoint is `/api/bookings/sync`.

## Architecture & Key Components

| Component | File | Responsibility |
| --- | --- | --- |
| `BookingDraft` / `BookingDraftStatus` | `apps/flutter/lib/features/bookings/domain/booking_draft.dart` | Models draft state (`pending`, `syncing`, `completed`, `failed`), `idempotencyKey`, `attemptCount`, `nextAttemptAt`, and `lastError`. |
| `BookingDraftStore` | `apps/flutter/lib/features/bookings/data/booking_draft_store.dart` | Persists drafts locally and provides lease-based `claimNext`, `markCompleted`, `scheduleRetry`, and `markFailed` transitions. |
| `BookingSyncWorker` | `apps/flutter/lib/features/bookings/data/booking_sync_worker.dart` | Listens to connectivity changes, drains the queue via `syncNow()`, applies exponential retry backoff (`retryBaseDelay`, `maxAttempts = 5`), and schedules wakeups. |
| `BookingSyncRuntime` | `apps/flutter/lib/features/bookings/data/booking_sync_runtime.dart` | Composition and lifecycle owner that opens the SQLite draft store, creates the HTTP client and reservation API, connects the connectivity stream, and constructs the worker. |
| `HttpBookingReservationApi` | `apps/flutter/lib/features/bookings/data/booking_reservation_api.dart` | Sends `POST /api/bookings` with the `Idempotency-Key` header and classifies HTTP errors as transient or terminal. |

## Runtime Composition & Lifecycle

`BookingSyncRuntime.open(...)` is the entry point for assembling the Flutter booking-sync dependencies:

1. Opens the SQLite-backed booking draft store.
2. Creates an `http.Client` for reservation requests.
3. Uses the supplied `Connectivity` instance or creates one.
4. Constructs `HttpBookingReservationApi` with the base URI, HTTP client, and optional biometric-unlock and secure-session dependencies.
5. Constructs `BookingSyncWorker` with the store, API implementation, and connectivity-change stream.

The runtime owns these resources. Its idempotent `dispose()` method disposes the worker, closes the HTTP client, and closes the draft store. The runtime wires the dependencies together; queue draining, retry decisions, and wakeup scheduling remain the worker's responsibility.

## Background scheduling on Android and iOS

`WorkmanagerBookingScheduler` registers `worksphere.booking.sync` with a requested 15-minute period and a connected-network constraint. The dispatcher opens its own runtime and closes it after the sync attempt. Drafts requiring a foreground session remain queued until the app can process them.

- **Android:** WorkManager periodic work has a minimum interval of 15 minutes. Execution is inexact and may be delayed by Doze, battery optimization, or app standby. The connected-network constraint must be satisfied before work can run. Device connectivity alone does not guarantee that the API is reachable.
- **iOS:** Workmanager uses `BGTaskScheduler`. The system decides when to launch tasks based on usage and power conditions. An earliest start time is a lower bound, and periodic execution is not guaranteed. Background task registration and the appropriate background modes must be configured in the iOS host app according to the plugin instructions. Verify these settings in the host app before expecting background launches on a device.
- **Both platforms:** The worker's in-process retry timer runs only while its runtime is alive. Scheduled work may run later than requested. Keep the original draft and idempotency key available across launches.

See [Android periodic work](https://developer.android.com/reference/androidx/work/PeriodicWorkRequest), [Apple background tasks](https://developer.apple.com/documentation/uikit/using-background-tasks-to-update-your-app), and the [Workmanager setup guide](https://docs.page/fluttercommunity/flutter_workmanager/quickstart).

### Test sync locally

From `apps/flutter`, install dependencies and run the runtime and worker tests.

```bash
flutter pub get
flutter test test/features/bookings/booking_sync_runtime_test.dart
flutter test test/features/bookings/booking_sync_worker_test.dart
```

The tests use temporary SQLite databases and mocked HTTP and connectivity, so they do not require a device or a real background scheduler.

For a device check, launch the app with a reachable test backend, go offline, and queue a reservation. Restore connectivity and return to the app to verify the draft is processed or remains pending when foreground action is required. On Android or iOS, also background the app and inspect the platform logs for the scheduled task. A delayed or absent wake during a short observation window is expected under OS scheduling policies.

## Idempotency Keys & Lease Claiming

1. **Idempotency Key**: Each enqueued draft is assigned a stable `idempotencyKey` stored in `BookingDraft`. On every replay attempt, `HttpBookingReservationApi.createReservation` sends:
   - `POST /api/bookings`
   - `Idempotency-Key: <idempotencyKey>`
   - JSON-encoded reservation `payload`
2. **Lease-Based Worker Claiming**: `BookingSyncWorker._drainQueue()` calls `_store.claimNext(workerId: _workerId, now: DateTime.now(), leaseDuration: leaseDuration)` (default `leaseDuration` is 2 minutes). This transitions the draft to `syncing` and prevents duplicate concurrent submissions from multiple workers or overlapping reconnect events.
3. **Single-Flight Queue Drain**: `syncNow()` deduplicates concurrent drain calls through `_activeSync`.

## Error Classification, Seat-Hold Expirations & 409 Conflicts

`HttpBookingReservationApi` classifies non-`2xx` HTTP responses into `BookingReservationApiException(statusCode, isTransient)`:

- **Transient (`isTransient == true`)**: HTTP `408`, `425`, `429`, `>= 500`, or non-HTTP transport/network exceptions.
  - While `attemptCount + 1 < maxAttempts` (default `maxAttempts = 5`), `BookingSyncWorker` calls `_store.scheduleRetry(...)` with exponential backoff starting from `retryBaseDelay` (default `1s`), keeping the draft eligible for future reconnect/timer wakeups.
  - Once `maxAttempts` is reached, the draft is transitioned to `failed` via `_store.markFailed(...)`.
- **Terminal (`isTransient == false`)**: All other non-2xx responses, including `400`, `404`, `409 Conflict`, and `422`.
  - `BookingSyncWorker` does **not** retry terminal errors; it immediately calls `_store.markFailed(...)`. The API exception exposes the HTTP status in its error message, which is retained as the draft's `lastError` for UI presentation. In particular, HTTP 409 is terminal in this Flutter API implementation: the worker does not automatically invoke the DTN `ConflictResolver` or retry the reservation after a 409. The UI must present the conflict and let the user take the appropriate corrective action.

## Retry & Backoff State Machine

The Flutter worker uses a bounded retry state machine. Its defaults are `maxAttempts = 5`, `retryBaseDelay = 1 second`, and a two-minute draft lease.

| Event | Worker action | Draft outcome |
| --- | --- | --- |
| Draft enqueued | Persist draft and, when online, start a background sync | `pending` |
| Worker claims draft | Acquire a lease using the worker ID | `syncing` |
| Reservation succeeds | Mark the matching draft completed | `completed` |
| Network/transport failure or HTTP 408, 425, 429, or 5xx | Schedule a retry if the attempt limit has not been reached | `pending` with `nextAttemptAt` |
| Retry limit reached | Mark the draft failed | `failed` |
| Other non-2xx response, including HTTP 409 | Do not retry; mark failed | `failed` |
| Connectivity returns | Refresh drafts and trigger `syncNow()` | Eligible drafts are retried |

The delay is exponential: `retryBaseDelay * 2^(attempt - 1)`, capped at five minutes. With the default one-second base, the first retry delays are 1, 2, 4, and 8 seconds. The fifth request attempt is terminal if it also fails transiently; therefore the default is five total attempts, not five retries.

A retry timer is scheduled from the store's next eligible wake-up time. Connectivity changes can also trigger a queue drain. `syncNow()` is single-flight: concurrent callers share the active sync future rather than starting competing drains. The worker claims drafts with a default two-minute lease to reduce duplicate submissions by competing workers.

## Server Causal Sync Endpoint

The Next.js `POST /api/bookings/sync` route is a separate synchronization interface from the Flutter reservation API's `POST /api/bookings` request.

The causal-sync route accepts a `draftId` and `draftPayload`, along with optional client/node identity, mutation ID, server version, vector clock, parent clock, timestamp, and metadata. It creates or retrieves an `OfflineMutationQueue` for the draft/booking ID and submits an `OfflineMutation` to that queue.

The endpoint handles the queue outcomes as follows:

- **`BUFFERED`**: Returns HTTP 200 with `buffered: true` while a mutation waits for its causal predecessors.
- **`DUPLICATE`**: Returns HTTP 200 with `action: "DUPLICATE"` when a mutation is already applied or stale.
- **`APPLIED`**: Applies newly unblocked mutations in causal order, updates the server-side payload and version, and returns `action: "MERGED"`, the resolved payload, new version, and current vector clock.

The route also accepts identity-encoded JSON or gzip-compressed JSON, with compressed and decompressed payload size limits. Its queue and booking-state maps are in-memory maps in this route implementation; this should not be confused with the Flutter client's SQLite draft persistence.

## DTN Conflict Reconciliation

The web-side DTN worker in `src/worker/bookingSync/` provides a further conflict-reconciliation path. Its `SyncQueue` and `ConflictResolver` are distinct from the Flutter `BookingSyncWorker` and from the `/api/bookings/sync` route's `OfflineMutationQueue`.

`SyncQueue` stores drafts through `DraftStore` (IndexedDB when available, with an in-memory fallback). It compares local drafts with fetched server state and delegates concurrent-state resolution to `ConflictResolver`.

The resolver first normalizes and compares the draft and server vector clocks:

| Causal relationship | Resolution |
| --- | --- |
| Draft is `after` server | Apply the draft mutations over the server payload. |
| Draft is `before` server | Adopt server state while retaining draft-only fields absent from the server. |
| Clocks are `equal` | Use the server payload. |
| Clocks are `concurrent` | Resolve fields using the conflict rules below. |

Concurrent field conflicts use deterministic strategies:

- **Cancellation tombstone**: A server-side cancellation cannot be silently undone by a stale or concurrent draft. It preserves the server cancellation and requires user input. An offline draft cancellation propagates as a `CANCELLED` tombstone.
- **Critical booking fields**: Conflicts involving fields such as `status`, `venueId`, `userId`, `date`, `startTime`, `endTime`, `seatId`, `deskId`, or `roomId` retain the server value and require user intervention.
- **Additive collections**: Configured collection fields such as `amenities`, `equipment`, `tags`, `attendees`, and `addOns` are merged using set union.
- **Other conflicting fields**: A last-write-wins register compares timestamps, then Lamport times, then node IDs as a deterministic tie-breaker.

The resolver merges vector-clock counters when reconciling concurrent states. The resulting `MergeResult` includes the resolved payload, resolution action, causal order, merged clock, field-level conflict details, and whether user input is required.

When `SyncQueue` receives a merge requiring user input, it retains the draft in `conflict` state and dispatches a `booking_sync_conflict` event instead of automatically retrying it. Resolved updates are sent with an idempotency key and the next server version.

### DTN Retry Behavior

The DTN `SyncQueue` has its own retry metadata and policy; it does not use the Flutter worker's five-minute-capped backoff.

- Its default retry limit is five failed processing attempts.
- It uses the shared `calculateBackoff` helper with a one-second base, exponential growth, a 30-second maximum, and up to 50% positive jitter.
- With five total processing attempts, the four scheduled retry delays begin at 1, 2, 4, and 8 seconds; each delay can include up to 50% positive jitter, subject to the 30-second cap.
- Once the retry limit is reached, the draft enters `dead_letter`.
- A conflict requiring user input is retained in `conflict` state and is not automatically retried.

The DTN retry metadata is held in the `SyncQueue` instance's in-memory retry-state map, while draft records are stored through `DraftStore`. Do not assume that the retry counters or scheduled retry timestamps survive a process restart.


## Offline-to-Online Sync Sequence

```mermaid
sequenceDiagram
    actor User
    participant UI as BookingReservationScreen
    participant Worker as BookingSyncWorker
    participant Store as BookingDraftStore
    participant API as Next.js (/api/bookings)

    User->>UI: Submit reservation while offline
    UI->>Worker: enqueueReservation(payload)
    Worker->>Store: enqueue(payload) -> status: pending, idempotencyKey
    Worker-->>UI: notifyListeners() (draft queued)

    Note over Worker: Connectivity restored (online = true)
    Worker->>Worker: syncNow() -> _drainQueue()
    loop While online and claimable draft exists
        Worker->>Store: claimNext(workerId, leaseDuration: 2m)
        Store-->>Worker: draft (status: syncing)
        Worker->>API: POST /api/bookings (Idempotency-Key: draft.idempotencyKey)

        alt 2xx Success (or idempotent replay match)
            API-->>Worker: 200/201 Created
            Worker->>Store: markCompleted(idempotencyKey, workerId)
        else Transient Error (408 / 425 / 429 / 5xx / network) & attempts < maxAttempts
            API-->>Worker: BookingReservationApiException(isTransient: true)
            Worker->>Store: scheduleRetry(retryAt = now + backoff, lastError)
            Note over Worker: _scheduleNextWakeup() sets _retryTimer
        else 409 Conflict / Seat Hold Expired / Non-transient 4xx
            API-->>Worker: BookingReservationApiException(statusCode: 409, isTransient: false)
            Worker->>Store: markFailed(idempotencyKey, lastError)
            Worker-->>UI: notifyListeners() -> surface conflict/expiration
        end
    end
```
