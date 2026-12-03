# Flutter `SseClient` Stream Lifecycle, Heartbeat Handling, and `Last-Event-ID` Resumption

## 1. Overview

[`SseClient`](../../apps/flutter/lib/core/api/sse_client.dart) provides a lightweight, lifecycle-safe Server-Sent Events (SSE) client for the WorkSphere Flutter app. It manages:

- The underlying `GET` HTTP stream (`Accept: text/event-stream`, `Cache-Control: no-cache`) via `package:http`.
- Line-by-line SSE frame parsing (`event:`, `data:`, `id:`, and `:` comment lines) into `SseEvent` records on a broadcast `Stream<SseEvent>`.
- Automatic `Last-Event-ID` cursor tracking and resumption across reconnects.
- Exponential reconnect backoff on stream closure or connection errors.
- Deterministic resource cleanup via `dispose()`.

For the backend replay contract and PartyKit WebSocket integration, see [WorkSphere Flutter SSE & PartyKit WebSocket Client Integration](../architecture/flutter-sse-and-partykit-realtime.md) and [Replayable Reservation Availability SSE](../architecture/replayable-reservation-availability-sse.md).

---

## 2. Public API (`SseClient` & `SseEvent`)

| Symbol                  | Type               | Description                                                                                                                                                    |
| :---------------------- | :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SseEvent`              | `class`            | Immutable event frame with `event` (`String`, defaults to `'message'`), `data` (`String`, newline-joined for multi-line `data:` fields), and `id` (`String?`). |
| `uri`                   | `Uri`              | Target SSE endpoint URI.                                                                                                                                       |
| `initialReconnectDelay` | `Duration`         | Initial backoff delay before the first reconnect attempt (default: `1s`).                                                                                      |
| `maxReconnectDelay`     | `Duration`         | Upper bound for exponential reconnect backoff (default: `30s`).                                                                                                |
| `events`                | `Stream<SseEvent>` | Broadcast stream of parsed SSE frames and connection errors.                                                                                                   |
| `lastEventId`           | `String?`          | Most recent valid non-empty `id` received from the server.                                                                                                     |
| `isDisposed`            | `bool`             | Whether `dispose()` has been called.                                                                                                                           |
| `connect()`             | `void`             | Initiates the SSE connection if not already disposed, connecting, or awaiting a reconnect timer.                                                               |
| `dispose()`             | `Future<void>`     | Cancels reconnect timers and stream subscriptions, closes the `http.Client`, and closes the `events` stream controller.                                        |

---

## 3. Stream Lifecycle & Reconnect Backoff

```mermaid
stateDiagram-v2
    [*] --> Idle: SseClient(...)
    Idle --> Connecting: connect()
    Connecting --> Streaming: HTTP 2xx & _parse(response.stream)
    Connecting --> ReconnectWait: HTTP != 2xx / exception
    Streaming --> ReconnectWait: onDone (_onConnectionClosed)\nor onError (_onConnectionFailure)
    ReconnectWait --> Connecting: Timer fires -> connect()
    Idle --> Disposed: dispose()
    Connecting --> Disposed: dispose()
    Streaming --> Disposed: dispose()
    ReconnectWait --> Disposed: dispose()
    Disposed --> [*]
```

### Connection & Guardrails (`connect()` / `_openConnection()`)

1. **Idempotent Entry**: `connect()` returns immediately if `_disposed`, `_connecting`, or `_reconnectTimer != null` is true, preventing duplicate concurrent sockets.
2. **HTTP Request Setup**: `_openConnection()` sends `GET <uri>` with:
   - `Accept: text/event-stream`
   - `Cache-Control: no-cache`
   - `Last-Event-ID: <_lastEventId>` (when `_lastEventId != null`)
3. **Disposal Race Protection**: If `dispose()` is called while awaiting `_httpClient.send(request)`, the response stream is drained (`response.stream.drain<void>()`) and `_openConnection()` returns without opening a subscription.
4. **Non-2xx Handling**: Any status code `< 200` or `>= 300` drains the response stream and throws `StateError('SSE request failed with HTTP <statusCode>.')`, routing through `_onConnectionFailure`.
5. **Subscription**: On HTTP `2xx`, `_reconnectAttempt` resets to `0`, and `_bodySubscription` listens to `_parse(response.stream)` with `cancelOnError: true`.

### Exponential Backoff (`_scheduleReconnect()`)

When the stream ends (`_onConnectionClosed`) or fails (`_onConnectionFailure`), `_scheduleReconnect()` schedules a single `Timer` (guarded by `_disposed || _reconnectTimer != null`):

- `exponent = _reconnectAttempt.clamp(0, 30)`
- `delay = (initialReconnectDelay.inMicroseconds * (1 << exponent)).clamp(0, maxReconnectDelay.inMicroseconds)`
- Increments `_reconnectAttempt` after computing the delay.
- When the timer fires, clears `_reconnectTimer` and invokes `connect()` if `!_disposed`.

### Disposal Contract (`dispose()`)

`dispose()` is idempotent and must be called by the owning controller or widget's `dispose()` method:

1. Sets `_disposed = true`.
2. Cancels `_reconnectTimer` and clears it to `null`.
3. Awaits `_bodySubscription?.cancel()` and clears it to `null`.
4. Resets `_connecting = false`, calls `_httpClient.close()`, and awaits `_events.close()`.

This guarantees no pending reconnect timers, zombie sockets, or late stream events fire after a screen is unmounted.

---

## 4. Frame Parsing & Heartbeat Handling

`_parse(Stream<List<int>> bytes)` decodes UTF-8 lines via `utf8.decoder.bind(bytes).transform(const LineSplitter())`:

- **Comment / Keep-Alive Heartbeats (`:`)**: Lines beginning with `:` (such as `: ping` or `: keepalive`) are skipped (`if (line.startsWith(':')) continue;`) without disturbing any in-progress event fields or emitting a frame.
- **Named `heartbeat` Events**: Endpoints such as `GET /api/reservations/events` emit structured `event: heartbeat` frames every 15 seconds with JSON `data:` and no `id:`. Because `data` is non-empty, `_parse` emits `SseEvent(event: 'heartbeat', data: ..., id: null)`. Since `event.id` is `null`, `_lastEventId` is **not** overwritten. Listeners can ignore `event.event == 'heartbeat'` or use it to track stream liveness.
- **Field Rules**:
  - `event:` sets the event name (defaults to `'message'` if omitted or empty).
  - `data:` appends a line to the payload buffer; multiple `data:` lines are joined with `'\n'` on dispatch.
  - `id:` sets `eventId` only when the value does **not** contain a null character (`\u0000`).
  - An empty line (`line.isEmpty`) dispatches the buffered `SseEvent` (if `data` is non-empty) and resets the frame buffer.

---

## 5. `Last-Event-ID` Resumption

In `_onEvent(SseEvent event)`:

```dart
if (event.id != null && event.id!.isNotEmpty) {
  _lastEventId = event.id;
}
```

Whenever the connection drops and `_scheduleReconnect()` triggers a fresh `_openConnection()`, `SseClient` automatically attaches:

```http
Last-Event-ID: <lastEventId>
```

On the server (`src/app/api/reservations/events/route.ts`), `replayVenueAvailabilityAfter(venueId, lastEventId)` replays any retained events strictly after that cursor. If the server emits `event: resync_required` (for example, when the cursor has expired from the replay window), the listener should perform a full REST snapshot refresh.

---

## 6. Usage Example: Venue Seat-Hold Listener

The following example shows how a Flutter widget or state controller subscribes to `/api/reservations/events` for live venue seat-hold updates, handles heartbeats and `resync_required`, and disposes `SseClient` cleanly on unmount:

```dart
import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:worksphere_app/core/api/sse_client.dart';

class VenueSeatHoldListener extends StatefulWidget {
  const VenueSeatHoldListener({
    super.key,
    required this.baseUri,
    required this.venueId,
    required this.onSeatHoldChanged,
    required this.onResyncRequired,
  });

  final Uri baseUri;
  final String venueId;
  final void Function(Map<String, dynamic> payload) onSeatHoldChanged;
  final Future<void> Function() onResyncRequired;

  @override
  State<VenueSeatHoldListener> createState() => _VenueSeatHoldListenerState();
}

class _VenueSeatHoldListenerState extends State<VenueSeatHoldListener> {
  late final SseClient _sseClient;
  StreamSubscription<SseEvent>? _subscription;

  @override
  void initState() {
    super.initState();
    final streamUri = widget.baseUri.replace(
      path: '/api/reservations/events',
      queryParameters: <String, String>{'venueId': widget.venueId},
    );

    _sseClient = SseClient(
      uri: streamUri,
      initialReconnectDelay: const Duration(seconds: 1),
      maxReconnectDelay: const Duration(seconds: 30),
    );

    _subscription = _sseClient.events.listen(
      _handleSseEvent,
      onError: (Object error, StackTrace stackTrace) {
        // Connection errors are surfaced here while SseClient schedules
        // exponential reconnect backoff automatically.
        debugPrint('Seat-hold SSE error: $error');
      },
    );

    _sseClient.connect();
  }

  void _handleSseEvent(SseEvent event) {
    if (event.event == 'heartbeat' || event.event == 'connected') {
      // Keep-alive / handshake frames; Last-Event-ID is unchanged.
      return;
    }

    if (event.event == 'resync_required') {
      // Cursor expired or invalid; fall back to full REST snapshot fetch.
      unawaited(widget.onResyncRequired());
      return;
    }

    if (event.event == 'availability' || event.event == 'desk_expired') {
      final decoded = jsonDecode(event.data);
      if (decoded is Map<String, dynamic>) {
        widget.onSeatHoldChanged(decoded);
      }
    }
  }

  @override
  void dispose() {
    unawaited(_subscription?.cancel());
    unawaited(_sseClient.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return const SizedBox.shrink();
  }
}
```

---

## 7. Related Files & Regression Tests

- Implementation: [`apps/flutter/lib/core/api/sse_client.dart`](../../apps/flutter/lib/core/api/sse_client.dart)
- Unit & lifecycle tests:
  - [`apps/flutter/test/core/api/sse_client_test.dart`](../../apps/flutter/test/core/api/sse_client_test.dart)
  - [`apps/flutter/test/core/api/sse_client_disposal_test.dart`](../../apps/flutter/test/core/api/sse_client_disposal_test.dart)
- Backend SSE route: [`src/app/api/reservations/events/route.ts`](../../src/app/api/reservations/events/route.ts)
