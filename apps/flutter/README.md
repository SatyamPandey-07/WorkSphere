# WorkSphere Flutter Client

Cross-platform Flutter application for WorkSphere (`worksphere_app`).

## SSE Client Reconnection & `Last-Event-ID` Replay

`SseClient` (`lib/core/api/sse_client.dart`) manages long-lived Server-Sent Events (SSE) streams with automatic `Last-Event-ID` replay, heartbeat monitoring, exponential backoff, and idempotent resource cleanup.

### Connection & `Last-Event-ID` Replay

1. Calling `connect()` issues a streaming `GET` request to `uri` with `Accept: text/event-stream` and `Cache-Control: no-cache`.
2. Whenever a dispatched frame carries a non-empty `id:` field (ignoring any ID containing `\u0000`), `SseClient` stores it in `lastEventId`.
3. On subsequent automatic reconnects or manual `reconnect()` calls, if `lastEventId` is non-null, `SseClient` attaches `Last-Event-ID: <lastEventId>` to the HTTP request headers so the server can resume missed events.
4. Successful HTTP `2xx` responses reset the reconnect attempt counter (`_reconnectAttempt = 0`).

### Disconnection Handling & Heartbeat Watchdog

- **Normal stream close / HTTP or transport error:** Cancels the inactivity watchdog, clears the active stream subscription, emits non-close errors onto `events`, and schedules a reconnect with exponential backoff starting at `initialReconnectDelay` (default `1s`) and doubling up to `maxReconnectDelay` (default `30s`).
- **Stalled connection watchdog:** Each incoming line from the SSE byte stream resets an inactivity timer bounded by `inactivityTimeout` (default `45s`). If no data or heartbeat comments arrive before the deadline, `SseClient` emits an `SseConnectionException` error on `events`, cancels the stalled subscription, and schedules a reconnect.
- **Manual `reconnect()`:** Increments an internal connection generation counter so stale callbacks from the prior connection are ignored, cancels pending reconnect/watchdog timers and the previous subscription, preserves `lastEventId`, and immediately opens a fresh connection. Overlapping `reconnect()` calls coalesce onto the active future.

### Disposal & Lifecycle Cleanup

Always cancel active `StreamSubscription` listeners and call `await client.dispose()` when leaving a screen or `State` object:

- `dispose()` marks `isDisposed = true` immediately, increments the connection generation to ignore in-flight reads, cancels the inactivity and reconnect timers, cancels the HTTP body subscription, closes the underlying `http.Client`, and closes the broadcast `events` stream controller.
- Repeated or concurrent calls to `dispose()` return the same cleanup `Future` safely.

### Usage Example

```dart
import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:worksphere_app/core/api/sse_client.dart';

class VenueUpdatesController {
  VenueUpdatesController(Uri eventsUri) : _client = SseClient(uri: eventsUri);

  final SseClient _client;
  StreamSubscription<SseEvent>? _subscription;

  void start() {
    _subscription = _client.events.listen(
      (event) {
        debugPrint('SSE [${event.id ?? "-"}] ${event.event}: ${event.data}');
      },
      onError: (Object error, StackTrace stackTrace) {
        // Watchdog timeouts emit SseConnectionException; reconnection continues automatically.
        debugPrint('SSE stream warning: $error');
      },
    );
    _client.connect();
  }

  Future<void> forceRefresh() => _client.reconnect();

  Future<void> stop() async {
    await _subscription?.cancel();
    _subscription = null;
    await _client.dispose();
  }
}
```
