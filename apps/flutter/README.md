# WorkSphere Flutter Client

Cross-platform Flutter application for WorkSphere (`worksphere_app`).

## Quick Commands

Run all commands from `apps/flutter`:

```bash
flutter pub get
flutter analyze
flutter test
```

## Local IDE Setup

### Required SDK

`pubspec.yaml` requires **Flutter 3.50.0 or newer** and **Dart 3.14.0 or newer** (both below 4.0.0). Dart ships with Flutter, so you only need to install Flutter. Check your version:

```bash
flutter --version
```

With an older SDK, `flutter pub get` fails with `version solving failed` and a message such as `worksphere_app requires SDK version >=3.14.0 <4.0.0`. Run `flutter upgrade`, or point your IDE at a newer SDK.

### First-time setup

From the repository root:

```bash
cd apps/flutter
flutter pub get
flutter analyze
```

`flutter pub get` downloads the packages and writes `.dart_tool/package_config.json`, which the Dart analysis server uses to resolve `package:` imports. That file is generated on your machine and is not committed.

### Fixing `uri_does_not_exist`

If the editor (`dartAnalysisLSP`) marks imports such as `package:flutter/material.dart` with `Target of URI doesn't exist`, `.dart_tool/package_config.json` is usually missing or out of date.

1. Run `flutter pub get` in `apps/flutter`.
2. Check that `apps/flutter/.dart_tool/package_config.json` now exists.
3. Make the IDE re-read it:
   - **VS Code** (with the Flutter extension): open the `apps/flutter` folder, then run **Dart: Restart Analysis Server** from the Command Palette. If the extension picked up the wrong SDK, run **Dart: Change SDK** or set `dart.flutterSdkPath` in your settings.
   - **Android Studio** (with the Flutter plugin): open the `apps/flutter` folder as the project, check that the Flutter SDK path in the settings points to a supported version, then restart the IDE.

If errors remain, reset the generated files and fetch the packages again:

```bash
flutter clean
flutter pub get
```

An error that survives these steps and names a relative path (`../..`) or a package missing from `pubspec.yaml` is a wrong import in that file, not a problem with your setup. As of January 2027, `main` has three such errors: one in `lib/core/api/sse_client_test.dart` and two in `test/features/bookings/presentation/pending_draft_badge_test.dart`. `flutter analyze` on `main` also reports other errors that are unrelated to IDE setup.

See the [offline booking sync guide](../../docs/FLUTTER_OFFLINE_BOOKING_SYNC.md#background-scheduling-on-android-and-ios) for Android and iOS scheduling constraints and local sync checks.

Pass `--dart-define=WORKSPHERE_API_BASE_URL=<url>` when targeting a custom backend environment (defaults to `https://worksphere.app`).

## Architecture & Folder Structure

`apps/flutter/lib/` follows a **feature-first layered architecture**:

```text
apps/flutter/lib/
├── main.dart                     # Bootstraps SecureSessionManager, BiometricUnlockGuard, BookingSyncRuntime, and WorkSphereThemeController
├── app/
│   └── router.dart               # GoRouter route tree, query-preserving auth redirects, and deep-link sanitization
├── core/
│   ├── api/                      # ApiClient (retry/jitter REST client) and SseClient (streaming + Last-Event-ID replay)
│   ├── auth/                     # SecureSessionManager (secure credential storage/JWT refresh) and BiometricUnlockGuard
│   └── theme/                    # WorkSphereThemeController (light/dark/high-contrast theme persistence)
└── features/
    ├── bookings/                 # Offline-first reservation queue (data/, domain/, presentation/)
    │   ├── data/                 # SqliteBookingDraftStore (sqflite), BookingSyncWorker, BookingSyncRuntime, BookingConnectivity, BookingReservationApi
    │   ├── domain/               # BookingDraft models, status enums, and date normalization
    │   └── presentation/         # BookingReservationScreen, SeatHoldCountdownBadge
    ├── itinerary/                # Multi-stop day planner, stored on device (data/, domain/, presentation/)
    ├── venue_discovery/          # Venue catalog, amenity filtering, and MapLibre map view (data/, domain/, presentation/)
    ├── solana_escrow/            # Solana escrow inspection, signature copy, and payout progress UI (data/, domain/, presentation/)
    └── settings/                 # App preferences and session/theme settings screens (presentation/)
```

### Module Responsibilities & Data Flow

- **`main.dart` & `app/`:** `main.dart` initializes `SecureSessionManager`, wires `BiometricUnlockGuard` (clearing cached session keys on permanent OS lockout), opens `BookingSyncRuntime`, restores `WorkSphereThemeController`, and mounts `WorkSphereApp`. `app/router.dart` routes between screens while sanitizing relative deep links and preserving query parameters across `/sign-in` redirects.
- **`core/`:** Shared cross-cutting infrastructure:
  - `core/api/` wraps REST calls (`ApiClient`) and live event streams (`SseClient`).
  - `core/auth/` manages Clerk JWTs in `FlutterSecureStorage` and single-flight biometric verification.
  - `core/theme/` persists and notifies light/dark/high-contrast theme mode updates.
- **`features/bookings/`:** UI screens enqueue booking payloads into `SqliteBookingDraftStore` with client-generated `idempotency_key`s. `BookingSyncRuntime` monitors connectivity/app lifecycle and drives `BookingSyncWorker`, which claims leased drafts, enforces biometric unlock when needed, and posts to `BookingReservationApi`.
- **`features/venue_discovery/`:** Loads paginated venue listings from the backend via `data/`, models viewport bounds and filter criteria in `domain/`, and drives `VenueDiscoveryScreen`, amenity filter controllers, and `MapLibre` map controllers in `presentation/`.
- **`features/solana_escrow/`:** Fetches on-chain escrow state (`data/`), maps escrow milestones (`domain/`), and displays progress/transaction signature actions (`presentation/`).
- **`features/settings/`:** Exposes user preferences, theme switching, and account controls wired to `core/theme/` and `core/auth/`.

## Testing & Mock Setup Guide

All unit and widget tests mirror `apps/flutter/lib/` under `apps/flutter/test/` (`*_test.dart`).

### Running Tests

Run from `apps/flutter`:

```bash
flutter test                                                # Full suite
flutter test test/features/bookings/                        # Single feature directory
flutter test test/core/api/sse_client_test.dart             # Single test file
flutter test --plain-name "reconnecting"                    # Filter by test name
```

### Widget Testing Conventions

- Wrap widgets under test in `MaterialApp` (`await tester.pumpWidget(MaterialApp(home: ...))`) and use `tester.pumpAndSettle()` (or `tester.pump()` when testing active loading spinners/timers).
- Prefer stable `Key(...)` finders (e.g., `find.byKey(const Key('venue_amenity_filter_count'))`) alongside semantic `find.text(...)` / `find.byType(...)` assertions.
- Inject mock repositories or `MockClient` instances into screen constructors (`VenueDiscoveryScreen(repository: repository)`) so widget tests make zero real network calls.

### SQLite Testing with `sqflite_common_ffi`

Tests for `SqliteBookingDraftStore` and `BookingSyncRuntime` run offline on desktop/CI using `sqflite_common_ffi`:

1. Initialize FFI once in `setUpAll(sqfliteFfiInit)`.
2. Create an isolated temp directory per test (`Directory.systemTemp.createTemp(...)`) and clean it up in `tearDown` after closing all stores (`await store.close()` / `await runtime.dispose()`).
3. Pass `databaseFactory: databaseFactoryFfi` and `databasePath` into `SqliteBookingDraftStore.open(...)` or `BookingSyncRuntime.open(...)`:

```dart
setUpAll(sqfliteFfiInit);

final store = await SqliteBookingDraftStore.open(
  databasePath: path.join(tempDir.path, 'booking-drafts.db'),
  databaseFactory: databaseFactoryFfi,
);
```

### Mocking HTTP, SSE, and Auth Clients

- **REST (`ApiClient` / repositories):** Pass `MockClient` from `package:http/testing.dart` and deterministic `retryRandom` / `retryDelay` stubs (see `test/core/api/api_client_test.dart`) to test retries without real waits.
- **SSE (`SseClient`):** Return `http.StreamedResponse(Stream<List<int>>.fromIterable(...), 200)` from `MockClient` to test chunked `data:` parsing, `Last-Event-ID` headers, and watchdog reconnects, then always call `await sse.dispose()` before the test ends.
- **Auth & Biometrics:** Implement lightweight in-memory fakes for `SecureCredentialStore`, `ClerkTokenRefresher`, and `BiometricAuthenticator` (see `test/core/auth/session_manager_test.dart`) instead of touching platform keychains.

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
