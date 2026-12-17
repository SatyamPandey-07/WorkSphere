# Flutter `ApiClient` 401 Token-Refresh Coalescing & Retry-Once Guarantee

## 1. Overview

In the WorkSphere Flutter app, [`ApiClient`](../../apps/flutter/lib/core/api/api_client.dart) attaches a bearer access token (`Authorization: Bearer <token>`), `X-WorkSphere-Platform: flutter`, and `X-WorkSphere-App-Version` to every outgoing `GET`, `POST`, `PUT`, `PATCH`, and `DELETE` request.

When an access token expires while multiple UI widgets or background controllers issue parallel API calls, several requests can fail with `HTTP 401 Unauthorized` at the exact same moment. Without request coalescing, each failing call would independently trigger a token refresh, causing:

- Duplicate `/refresh` calls and wasted backend/auth round-trips.
- Refresh-token rotation races where the second refresh invalidates or collides with the first.
- Infinite retry loops if a refreshed token is still rejected.

`ApiClient` prevents these issues using **in-flight refresh coalescing** (`_refreshOnce()`) and a strict **retry-once guarantee** in `_send<T>()`.

---

## 2. Concurrent 401 Coalescing (`_refreshOnce`)

`ApiClient` maintains a single nullable `Completer<String?>? _refreshCompleter` field.

```dart
Future<String?> _refreshOnce() {
  final current = _refreshCompleter;
  if (current != null) return current.future;

  final completer = Completer<String?>();
  _refreshCompleter = completer;
  () async {
    try {
      final refresh = _refreshAccessToken;
      completer.complete(refresh == null ? null : await refresh());
    } catch (error, stackTrace) {
      completer.completeError(error, stackTrace);
    } finally {
      if (identical(_refreshCompleter, completer)) {
        _refreshCompleter = null;
      }
    }
  }();
  return completer.future;
}
```

### How It Works

1. **First 401 Caller Starts the Refresh**: When `_refreshCompleter` is `null`, the first 401 response allocates a new `Completer<String?>`, stores it in `_refreshCompleter`, and invokes `_refreshAccessToken()` asynchronously.
2. **Concurrent 401 Callers Coalesce**: Any additional requests that receive a `401` while `_refreshCompleter` is non-null immediately return `current.future` without calling `_refreshAccessToken()` again.
3. **Shared Resolution or Error Propagation**:
   - On success, `completer.complete(token)` wakes every waiting caller with the exact same fresh access token.
   - On error, `completer.completeError(error, stackTrace)` propagates the failure to all waiting callers.
4. **Cleanup for Future Cycles**: The `finally` block resets `_refreshCompleter = null` (guarded by `identical(_refreshCompleter, completer)`), ensuring subsequent `401` responses later in the session can initiate a fresh token-refresh cycle.

```mermaid
sequenceDiagram
    autonumber
    participant R1 as Request 1 (/one)
    participant R2 as Request 2 (/two)
    participant R3 as Request 3 (/three)
    participant Client as ApiClient._refreshOnce()
    participant Auth as _refreshAccessToken()
    participant API as Backend API

    par Concurrent Initial Requests
        R1->>API: GET /one (expired token)
        R2->>API: GET /two (expired token)
        R3->>API: GET /three (expired token)
    end

    API-->>R1: 401 Unauthorized
    API-->>R2: 401 Unauthorized
    API-->>R3: 401 Unauthorized

    R1->>Client: _refreshOnce() [_refreshCompleter == null]
    activate Client
    Client->>Auth: invoke _refreshAccessToken() (1 call)
    R2->>Client: _refreshOnce() [joins current.future]
    R3->>Client: _refreshOnce() [joins current.future]

    Auth-->>Client: 'fresh-token'
    Client-->>R1: 'fresh-token'
    Client-->>R2: 'fresh-token'
    Client-->>R3: 'fresh-token'
    deactivate Client

    Note over Client: finally resets _refreshCompleter = null

    par Single Retry per Request
        R1->>API: GET /one (Bearer fresh-token)
        R2->>API: GET /two (Bearer fresh-token)
        R3->>API: GET /three (Bearer fresh-token)
    end

    API-->>R1: 200 OK
    API-->>R2: 200 OK
    API-->>R3: 200 OK
```

---

## 3. The Retry-Once Guarantee

In `_send<T>()`, `ApiClient` enforces an explicit, bounded **at-most-once** retry policy:

```dart
var response = await _request(
  method: method,
  uri: uri,
  headers: headers,
  body: encodedBody,
);

if (response.statusCode == 401) {
  final String? refreshedToken;
  try {
    refreshedToken = await _refreshOnce();
  } catch (_) {
    throw const ApiException(
      message: 'Authentication refresh failed.',
      statusCode: 401,
    );
  }
  if (refreshedToken == null || refreshedToken.isEmpty) {
    throw _apiException(response);
  }
  response = await _request(
    method: method,
    uri: uri,
    headers: headers,
    body: encodedBody,
    accessToken: refreshedToken,
  );
}

if (response.statusCode < 200 || response.statusCode >= 300) {
  throw _apiException(response);
}
```

### Guarantee Rules

1. **No Recursive Retry Loops**: `_send<T>()` does **not** call itself or loop on `401`. After awaiting `_refreshOnce()`, it performs a single `_request(..., accessToken: refreshedToken)` and immediately falls through to the `statusCode < 200 || statusCode >= 300` check.
2. **Second `401` Fails Immediately**: If the retried request still returns `401` (or any other non-`2xx` status), `_send<T>()` throws `ApiException` with that status code and response body rather than attempting another refresh.
3. **Refresh Error Handling**: If `_refreshAccessToken()` throws, every coalesced request throws `ApiException(message: 'Authentication refresh failed.', statusCode: 401)` without issuing a retry.
4. **Empty / Null Token Guard**: If `_refreshAccessToken` is omitted or returns `null` / `""`, no retry is sent and the original `401` response is surfaced as an `ApiException`.

---

## 4. Verification & Unit Tests

Behavior is verified in [`apps/flutter/test/core/api/api_client_test.dart`](../../apps/flutter/test/core/api/api_client_test.dart):

- **`shares one refresh across three simultaneous 401 responses`**: Sends three concurrent `GET` requests that all receive `401`, asserts `_refreshAccessToken` is invoked exactly once (`refreshCount == 1`), verifies all 6 total HTTP requests (`3` initial + `3` retries), and confirms all retries carry `Authorization: Bearer fresh-token`.
- **`releases all waiters on refresh failure and allows a later refresh`**: Fails the first shared refresh with a `StateError`, confirms both coalesced requests reject with `ApiException` while `_refreshCompleter` is cleared, and verifies a subsequent `401` initiates a second refresh cleanly.
