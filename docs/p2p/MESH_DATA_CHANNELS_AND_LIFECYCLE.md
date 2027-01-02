# WebRTC Mesh Data Channels & Peer Lifecycle Reconnection

Architecture and state-machine reference for [`useMeshDataChannels`](../../src/hooks/useMeshDataChannels.ts), [`usePeerLifecycle`](../../src/hooks/usePeerLifecycle.ts), and [`PeerConnectionManager`](../../src/lib/p2p/PeerConnectionManager.ts).

## Components & Responsibilities

| Module | Role | Key Defaults |
| --- | --- | --- |
| `useMeshDataChannels` | Managed signaling/mesh socket lifecycle, generation fencing, exponential backoff, browser recovery (`visibilitychange`, `online`), and throttled `USER_TYPING` indicators | `baseDelayMs = 250`, `maxDelayMs = 15_000`, `debounceMs = 100`, `TYPING_BROADCAST_THROTTLE_MS = 2_000`, `TYPING_INDICATOR_TIMEOUT_MS = 3_000` |
| `usePeerLifecycle` | React wrapper around `PeerConnectionManager` that mirrors `ConnectionState` on a `500ms` interval and enforces unmount `tearDown()` | Initial state `'new'`, re-initializes on `config.peerId` change |
| `PeerConnectionManager` | Wraps `RTCPeerConnection` + ordered/default `RTCDataChannel`, exchanges `PING`/`PONG` heartbeats, and tears down stale connections | `iceServers = stun:stun.l.google.com:19302`, `heartbeatIntervalMs = 2000`, `missedHeartbeatThreshold = 3` |

---

## 1. `useMeshDataChannels` Lifecycle & Reconnect Backoff

`useMeshDataChannels` tracks connection progression across five `MeshConnectionPhase` states: `IDLE`, `CONNECTING`, `OPEN`, `BACKOFF_WAITING`, and `CLOSED`.

### State Diagram

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> CONNECTING : connect() / scheduleReconnect()
    CONNECTING --> OPEN : socket open (reset attempt=0)
    CONNECTING --> BACKOFF_WAITING : close / error [same generationId]
    OPEN --> BACKOFF_WAITING : close / error [same generationId]
    OPEN --> CONNECTING : scheduleReconnect() after debounceMs
    BACKOFF_WAITING --> CONNECTING : backoff timer fires [same generationId]
    IDLE --> CLOSED : disconnect()
    CONNECTING --> CLOSED : disconnect()
    OPEN --> CLOSED : disconnect()
    BACKOFF_WAITING --> CLOSED : disconnect()
    CLOSED --> CONNECTING : connect() / scheduleReconnect()
```

### Generation Fencing & Deduplication
- Every connection attempt increments `generationRef` (`generationId`) and sets `handshakeInFlightRef = true` to suppress overlapping handshakes.
- `terminalGenerationRef` ensures a combined `error` + `close` event from the same socket generation schedules only one backoff cycle.
- On `OPEN`, `attempt` resets to `0`, `handshakeInFlightRef` clears, and `lastTypingBroadcastAtRef` resets.
- `disconnect()` and unmount increment `generationRef`, clear `debounceTimerRef` and `reconnectTimerRef`, clear typing peer expiry timers, strip socket event listeners/handlers, close the socket (`1000`, `"client_teardown"`), and transition to `CLOSED`.

### Exponential Backoff Formula
`computeReconnectBackoffMs(attempt, baseDelayMs = 250, maxDelayMs = 15_000)` clamps parameters safely and doubles per failed attempt up to `maxDelayMs`:

```ts
safeBase = Math.max(50, Math.floor(baseDelayMs))
safeMax  = Math.max(safeBase, Math.floor(maxDelayMs))
delayMs  = Math.min(safeMax, safeBase * 2 ** Math.max(0, Math.floor(attempt)))
```

| Attempt | Default Delay (`base = 250ms`, `max = 15s`) |
| --- | --- |
| `0` | `250 ms` |
| `1` | `500 ms` |
| `2` | `1,000 ms` |
| `3` | `2,000 ms` |
| `6+` | Capped at `15,000 ms` |

### Browser Discovery / Wakeup Recovery & Presence
- **Visibility & Network listeners:** `document` `visibilitychange` (when `visibilityState === "visible"`) and `window` `online` events call `scheduleReconnect()`, which debounces calls by `debounceMs` (`100ms`) before invoking `attemptConnect()`.
- **Typing channel (`USER_TYPING`):** Outbound typing updates require socket `readyState === 1` (if defined) and enforce `TYPING_BROADCAST_THROTTLE_MS` (`2_000ms`) when `isTyping` is `true` (`isTyping: false` sends immediately and clears the throttle clock). Inbound events ignore self (`event.peerId === peerId`) and auto-expire remote indicators after `TYPING_INDICATOR_TIMEOUT_MS` (`3_000ms`).

---

## 2. `usePeerLifecycle` & `PeerConnectionManager` Heartbeat

`usePeerLifecycle(config)` constructs a `PeerConnectionManager` whenever `config.peerId` changes, wraps `tearDown()` to immediately sync React state to `'closed'`, polls `managerRef.current.state` every `500ms`, and runs `tearDown()` on effect cleanup.

```mermaid
stateDiagram-v2
    [*] --> new : new PeerConnectionManager(config)
    new --> connecting : onconnectionstatechange
    connecting --> connected : DTLS/ICE established & DataChannel open
    connected --> connected : every heartbeatIntervalMs -> send PING / receive PONG
    connected --> disconnected : ICE/connection state disconnected
    connected --> failed : ICE/connection state failed
    new --> closed : missed heartbeats > threshold | dataChannel.onclose | tearDown()
    connecting --> closed : missed heartbeats > threshold | tearDown()
    connected --> closed : missed heartbeats > threshold | dataChannel.onclose | tearDown()
    disconnected --> closed : tearDown()
    failed --> closed : tearDown()
```

### Heartbeat & Stale-Peer Teardown
- **Heartbeat interval (`heartbeatIntervalMs`, default `2000ms`):** Periodically checks `Date.now() - lastHeartbeat`.
- **Stale threshold:** If elapsed time exceeds `heartbeatIntervalMs * missedHeartbeatThreshold` (`2000 * 3 = 6000ms` by default), `PeerConnectionManager` calls `tearDown()`. Otherwise, if `dataChannel.readyState === 'open'`, it transmits `'PING'`.
- **Responder & manual refresh:** Receiving `'PING'` over the `RTCDataChannel` refreshes `lastHeartbeat` and replies `'PONG'` when open; `usePeerLifecycle.recordHeartbeat()` exposes manual timestamp refreshes for external keepalives.
- **Deterministic cleanup (`tearDown()`):** Idempotent when `state === 'closed'`. Clears `heartbeatTimer`, closes and nulls `dataChannel`, closes `RTCPeerConnection`, sets `state = 'closed'`, and fires the optional `onDisconnectCallback(peerId)`.
