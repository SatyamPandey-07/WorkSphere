# CRDT Yjs Whiteboard Sync, Lease Locking & Undo Stack

Architecture and sequence reference for [`useMeshCanvasWhiteboard`](../../src/hooks/useMeshCanvasWhiteboard.ts) and [`whiteboardCore`](../../src/lib/whiteboard/whiteboardCore.ts).

---

## 1. Document Schema & LWW Tombstone Model

Whiteboard shapes live in a shared `Y.Array<Y.Map<unknown>>` keyed by `"shapes"` inside a `Y.Doc`. Rather than deleting entries physically from the `Y.Array`, mutations use Last-Write-Wins (LWW) timestamps (`clock`, `updatedAt`, `deletedAt`) and `deleted` tombstones:

| Operation | Helper in `whiteboardCore.ts` | Yjs Origin | Conflict / Clock Rule |
| --- | --- | --- | --- |
| Insert / upsert shape | `addShapeToDoc` | `localUserId` | Overwrites an existing matching `id` only if `!isDeleted \|\| now > delClock`; otherwise pushes a new `Y.Map` |
| Append stroke points | `applyShapePointsToDoc` | `localUserId` | Skips if `(isDeleted && now <= delClock)` or `now < curClock` |
| Partial update | `updateShapeInDoc` | `localUserId` | Captures `prevShape`, enforces tombstone & `curClock` checks, writes partial fields |
| Delete shape | `deleteShapeInDoc` | `localUserId` | Sets `deleted = true`, `deletedAt = max(now, curClock + 1)`, `clock = delClock` |
| Clear canvas | `clearCanvasInDoc` | `localUserId` | Marks every active shape deleted in one transaction and returns snapshots |

Every `shapes.observeDeep` notification projects the `Y.Array` via `shapeMapToData()` into React `shapeSnapshots`. High-frequency pointer points can be buffered through `useStrokeBuffer` (`THROTTLE_INTERVAL_MS = 16ms`, ~60fps) before flushing to the `Y.Doc`.

---

## 2. Dual-Transport CRDT Sync & Echo Prevention

`useMeshCanvasWhiteboard` pairs **PartyKit** (`y-partykit/provider`) as the authoritative sync channel with an optional **WebRTC mesh** (`useMeshDataChannels`) for low-latency peer relay:

```mermaid
sequenceDiagram
    participant UI as Local Canvas Action / Undo
    participant Doc as Y.Doc ("shapes")
    participant UM as Y.UndoManager
    participant Mesh as WebRTC Mesh (useMeshDataChannels)
    participant PK as YProvider (PartyKit + FailoverSync)

    UI->>Doc: doc.transact(..., localUserId)
    Doc->>UM: Records stack item (trackedOrigins={localUserId})
    Doc->>PK: Authoritative Yjs sync broadcast
    alt meshConnectedRef.current === true
        Doc->>Mesh: compressYjsUpdate(update) (origin in {localUserId, um})
        Mesh-->>UI: Remote peer receives compressed binary update
        Note over Mesh,Doc: Applies via Y.applyUpdate(doc, decompressed, "mesh")
        Note over Doc,Mesh: handleDocUpdate ignores origin === "mesh" to prevent echo
    end
    Note over PK: On disconnect, FailoverSyncManager transitions state until resynced
```

- **Echo Suppression (`handleDocUpdate`):** Updates with `origin === "mesh"` or remote provider origins are ignored; only updates originating from `localUserId` or `um` (`Y.UndoManager`) are compressed via `compressYjsUpdate` and sent via `mesh.sendToAll`.
- **Snapshot Failover:** `FailoverSyncManager` tracks WebSocket disconnects and holds `isConnected` false until both `sync === true` and `failoverSync.getStatus() !== "syncing_snapshot"`.
- **Latency Instrumentation:** Local compressed broadcasts record timestamps in `meshSendTimestamps` (capped at `1000` entries).

---

## 3. Sticky-Note Drag Lease Protocol

To avoid concurrent drags corrupting the same sticky note, `useMeshCanvasWhiteboard` exposes `acquireNoteLease(noteId)`, `releaseNoteLease(noteId)`, and `noteLeaseOwners`:

```mermaid
sequenceDiagram
    participant PeerA as Peer A (Requestor)
    participant WS as PartyKit WebSocket
    participant PeerB as Peer B (Observer)

    PeerA->>WS: HOLD_NOTE { noteId, userId, requestId }
    alt Lease available
        WS-->>PeerA: NOTE_LOCK_GRANTED { requestId } (within 3000ms)
        WS-->>PeerB: NOTE_LOCK_STATE { noteId, ownerUserId: PeerA }
        Note over PeerB: updateShape / deleteShape guard skips edits while leaseOwner !== localUserId
        PeerA->>WS: RELEASE_NOTE { noteId }
        WS-->>PeerB: NOTE_LOCK_STATE { noteId, ownerUserId: null }
    else Lease held or timeout
        WS-->>PeerA: NOTE_LOCK_DENIED { requestId } or 3000ms timeout -> resolves false
    end
```

- **Client Guard:** Both `updateShape` and `deleteShape` check `noteLeaseOwnersRef.current.get(id)`; if another `ownerId` (`!== localUserId`) holds the lease, local mutation is aborted.
- **Timeout Safety:** `acquireNoteLease` clears pending timers and resolves `false` after `NOTE_LEASE_REQUEST_TIMEOUT_MS` (`3000ms`) if no grant arrives or the WebSocket is not `OPEN` (`readyState === 1`).

---

## 4. Scoped Y.UndoManager Stack

Each session creates a per-user `Y.UndoManager` scoped exclusively to local mutations:

```ts
const um = new Y.UndoManager(shapes, {
  trackedOrigins: new Set([localUserId]),
});
```

- **Isolation:** Remote peer updates and `"mesh"` updates use different transaction origins and are never pushed onto the local user's undo stack.
- **Reactive Controls:** `stack-item-added` and `stack-item-popped` events recompute `canUndo` (`um.canUndo()`) and `canRedo` (`um.canRedo()`).
- **Undo/Redo Mesh Propagation:** Invoking `undo()` or `redo()` emits a `Y.Doc` update with `origin === um`, which passes `handleDocUpdate`'s filter (`origin === localUserId || origin === um`) so undo/redo actions replicate over the WebRTC mesh just like direct draws.

---

## 5. Awareness, Idle Heartbeat & Peer Typing

- **Activity & Idle Detection:** `extractAwarenessUsers` reads `lastActiveAt` and marks peers `"idle"` when inactive beyond `IDLE_TIMEOUT_MS` (`45000ms`), refreshed by a `HEARTBEAT_INTERVAL_MS` (`5000ms`) monitor. `touchActivity()` restores `"active"` state on local input.
- **Ephemeral Typing Indicators:** `sendPeerTyping(blockId, isTyping)` emits `PEER_TYPING` packets over `provider.ws`, automatically clears any previously active `blockId`, and auto-expires active typing flags after `PEER_TYPING_DEBOUNCE_MS` (`2500ms`) or `presence_remove`.
