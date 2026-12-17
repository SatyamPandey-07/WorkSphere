# Yjs Snapshot Compaction, Delta Recovery, and Document Ownership

This guide describes how `SnapshotManager`, `OfflineCanvasProvider`, `CompactingCrdtJournal`, `CrdtDeltaSyncSession`, and `yjsCompression` coordinate Yjs updates and preserve document-instance invariants.

## 1. Document ownership and single-instance invariants

A `Y.Doc` is the in-memory CRDT document. Components participating in one editor session must receive and use the same document instance.

The ownership rules are:

- The editor creates its `Y.Doc` and passes it to the collaboration provider and `SnapshotManager`.

- `SnapshotManager` assigns `options.doc` to its `doc` property. It does not construct a replacement document.

- `OfflineCanvasProvider` and `CrdtDeltaSyncSession` retain the document passed through their options.

- Incoming updates are applied to the retained document using `Y.applyUpdate`.

- State vectors and outgoing deltas are encoded from that document.

- `Y.mergeUpdates` combines encoded update payloads. It does not create or replace a `Y.Doc`.

The Monaco collaborative editor follows this ownership pattern:

```ts

const doc = new Y.Doc();

doc.gc = true;



const snapshotManager = new SnapshotManager({

&#x20; doc,

&#x20; roomId,

&#x20; storage: createHttpSnapshotStorage(),

});



const provider = new YPartyKitProvider(partykitHost, roomId, doc, {

&#x20; connect: true,

});

```

The provider and snapshot manager therefore operate on the same in-memory document for that editor session.

### Separate tabs and peers

A JavaScript `Y.Doc` object is not automatically shared between browser tabs. Separate tabs or peers can have separate documents and converge by exchanging Yjs state updates.

The regression test `src/__tests__/crdt/yjsSingleInstanceSync.test.ts` creates `docA` and `docB`, encodes an update from A, applies it to B, and checks that B contains the expected text.

Consequently:

- Do not describe cross-tab synchronization as sharing one in-memory `Y.Doc`.

- Do not create a replacement document inside a manager or session that received an existing document.

- Use Yjs state-vector and update exchange to synchronize distinct peer documents.

- The two-document test demonstrates update convergence; it does not establish a particular BroadcastChannel or tab-leader architecture.

## 2. Component responsibilities

| Component | Responsibility |

| --- | --- |

| `SnapshotManager` | Buffers updates, persists snapshots and deltas, compacts history, and restores document state. |

| `SnapshotStorage` | Defines persistence operations for snapshots and deltas. |

| `OfflineCanvasProvider` | Observes local document updates and sends them online or journals them offline. |

| `CompactingCrdtJournal` | Merges queued offline update frames into a compact journal entry. |

| `CrdtDeltaSyncSession` | Exchanges state vectors and compressed deltas with a peer. |

| `yjsCompression` | Encodes and decodes Yjs update payloads using supported compression formats. |

There are two distinct compaction paths:

1\. **Snapshot compaction** creates a durable baseline and retires deltas already represented by that baseline.

2\. **Offline journal compaction** merges queued local update frames before replaying them to PartyKit.

Both use `Y.mergeUpdates`, but they manage different data and have different persistence lifecycles.

## 3. Snapshot and delta lifecycle

`SnapshotManager` listens to updates on its injected document. It records update bytes, sequence information, and checksums, and tracks operations since the previous snapshot.

Compaction can be triggered by the configured operation threshold or background interval.

The compaction process is:

1\. Flush pending delta writes and capture the highest flushed sequence number.

2\. Encode the current document state vector.

3\. If a previous snapshot exists, compute the update missing from its state vector and merge that differential update with the previous snapshot update. Otherwise, encode the full document state.

4\. Construct a snapshot containing the room ID, update, state vector, checksum, operation count, timestamp, and compression metadata.

5\. Persist the new snapshot.

6\. Only after snapshot persistence succeeds, delete deltas covered by the snapshot's flushed sequence boundary.

7\. Update checkpoint state and account only for operations included in the snapshot.

Persisting the snapshot before deleting superseded deltas avoids intentionally removing delta history before the replacement baseline has been saved.

`compactionInFlight` prevents overlapping compaction tasks within one manager. The operation count is adjusted using the operations included in the completed snapshot, so updates received during asynchronous persistence are not incorrectly treated as compacted.

### Snapshot and delta sequence diagram

```mermaid

sequenceDiagram

&#x20;   participant Editor

&#x20;   participant Doc as Y.Doc

&#x20;   participant Manager as SnapshotManager

&#x20;   participant Storage as SnapshotStorage



&#x20;   Editor->>Doc: Apply local Yjs transaction

&#x20;   Doc-->>Manager: Update event

&#x20;   Manager->>Manager: Buffer update, sequence and checksum

&#x20;   Note over Manager: Compaction threshold or interval reached



&#x20;   Manager->>Storage: Append pending deltas

&#x20;   Storage-->>Manager: Writes completed

&#x20;   Manager->>Doc: Encode state vector

&#x20;   Manager->>Manager: Merge previous snapshot with differential update

&#x20;   Manager->>Storage: Save new snapshot

&#x20;   Storage-->>Manager: Snapshot persisted

&#x20;   Manager->>Manager: Acquire exclusive GC write lock

&#x20;   Manager->>Storage: Delete deltas through flushed sequence

&#x20;   Storage-->>Manager: Covered deltas deleted

&#x20;   Manager->>Manager: Release lock and update checkpoint



&#x20;   Note over Manager,Storage: Later, recovery begins



&#x20;   Manager->>Storage: Load snapshot

&#x20;   Storage-->>Manager: Snapshot baseline

&#x20;   Manager->>Manager: Decompress and verify checksum

&#x20;   Manager->>Doc: Apply baseline with Y.applyUpdate

&#x20;   Manager->>Manager: Acquire shared GC read lock

&#x20;   Manager->>Storage: List remaining deltas

&#x20;   Storage-->>Manager: Deltas ordered by sequence

&#x20;   loop Each remaining delta

&#x20;       Manager->>Manager: Decompress and verify checksum

&#x20;       Manager->>Doc: Apply valid delta with Y.applyUpdate

&#x20;   end

&#x20;   Manager->>Manager: Release read lock

&#x20;   Manager->>Doc: Compute converged state vector

```

The storage adapter is shown as a logical participant. Its persistence guarantees depend on the selected backend.

## 4. Recovery and integrity checks

Recovery applies state to the manager's existing document; it does not replace that document.

The recovery sequence is:

1\. Load the stored baseline snapshot. If none exists, there is no snapshot baseline to recover.

2\. Decompress the snapshot update and state vector when required.

3\. Verify the baseline checksum. A mismatch raises `SnapshotIntegrityError`.

4\. Compare the local document state vector with the baseline state vector.

5\. Apply the baseline to the existing document using `Y.applyUpdate`.

6\. Acquire the shared GC read lock while listing and replaying deltas.

7\. Process deltas in ascending sequence order. Decompress each compressed payload and verify its checksum before applying it.

8\. Skip a corrupt delta with a warning rather than applying unverified bytes.

9\. Release the read lock and compute the resulting checksum and state vector.

The recovery result includes recovery status, whether the document was behind the baseline, checksums, the number of applied deltas, and convergence information.

### GC lock coordination

Compaction uses the exclusive GC write lock when deleting deltas covered by a flushed snapshot. Recovery uses the shared read lock while listing and replaying deltas.

This coordinates delta garbage collection with recovery:

- Recovery can enumerate and replay delta history while holding the read lock.

- Compaction's exclusive deletion step waits for readers to release their shared lock.

- The lock protects the delta cleanup/replay critical section; it is not a cross-tab document-sharing mechanism.

## 5. Snapshot storage backends

`SnapshotStorage` exposes operations for saving, loading, and deleting snapshots and appending, listing, and deleting deltas.

The repository includes multiple implementations:

| Backend | Behavior |

| --- | --- |

| `InMemorySnapshotStorage` | Keeps snapshots and deltas in process-local maps. Data survives only for the lifetime of the process. |

| `RedisSnapshotStorage` | Stores a room record containing the serialized snapshot and delta list under a room-specific Redis key. |

| `createHttpSnapshotStorage()` | Sends snapshot and delta operations to the `/api/whiteboard` API using HTTP requests. |

| `IndexedDBSnapshotStorage` | Persists snapshots and indexed deltas in browser IndexedDB. |

The Monaco editor wiring uses `createHttpSnapshotStorage()`.

Do not assume that all backends have identical transaction or atomicity guarantees. The HTTP adapter exposes separate requests for saving a snapshot and purging deltas. The Redis adapter reads and writes a room record containing both snapshot and deltas, but its read-modify-write operations should not be described as atomic unless the underlying client/API guarantees it.

## 6. Offline journal compaction and replay

`OfflineCanvasProvider` receives an existing `Y.Doc` through its constructor and attaches an update listener to that document.

- Local updates are sent to the connected socket when online.

- When offline, update bytes are appended to `CompactingCrdtJournal`.

- Updates whose origin is `remote-sync` are ignored by the provider's local-update listener.

- When a socket is attached, `attachSocketAndReplay` flushes pending journal writes, marks the provider online, and asks the journal to replay its compacted payload.

`CompactingCrdtJournal` merges multiple queued update frames with `Y.mergeUpdates` and persists a single merged journal entry. It uses an in-memory fallback when IndexedDB is unavailable.

During replay, the merged update is compressed, encoded into binary frames, sent to PartyKit, and the journal is cleared after sending.

This journal is an offline transport queue. It is not the same as the durable snapshot baseline maintained by `SnapshotManager`.

## 7. State-vector delta synchronization

`CrdtDeltaSyncSession` is another consumer of an injected `Y.Doc`.

1\. `initiateStateVectorHandshake()` sends the local document's encoded state vector.

2\. On receiving a peer state vector, the session computes the missing update with `Y.encodeStateAsUpdate(this.doc, remoteStateVector)`.

3\. It compresses the delta and sends an update frame.

4\. On receiving an update frame, it decompresses the payload and applies it to the same retained document using `Y.applyUpdate`.

This permits two distinct documents to exchange only the state missing from the receiver's vector. It does not require both peers to share one document object.

## 8. Compression formats and compatibility

`yjsCompression.ts` supports legacy synchronous compression and the newer asynchronous wire format.

### Legacy v1

`compressYjsUpdate` uses LZ77 and a four-byte magic header:

- Bytes: `59 5A 43 01` (`YZC`, version 1).

- The header is followed by a four-byte big-endian uncompressed-size field.

- Small inputs can be returned unchanged.

- `decompressYjsUpdate` returns input unchanged when the v1 header is absent.

- The decoder rejects claimed uncompressed sizes above its 10 MiB limit.

### Wire v2

The v2 frame begins with `59 5A 43 02`, followed by a one-byte codec identifier:

| Codec | Identifier | Meaning |

| --- | --- | --- |

| RAW | `0x00` | Uncompressed update bytes |

| DEFLATE_RAW | `0x01` | Raw DEFLATE stream |

| BROTLI | `0x02` | Brotli stream |

| LZ77 | `0x03` | LZ77 payload inside a v2 frame |

The asynchronous compressor avoids stream compression for payloads of 512 bytes or less. For larger payloads it prefers an available native compression stream and retains compressed data only when it is smaller than the original. LZ77 is the fallback when native streams are unavailable or unsuitable; otherwise the payload can remain raw.

The decoder accepts v2 frames, legacy v1 packets, and bare Yjs updates. The v2 decoder enforces a 10 MiB decoded-size limit for stream decompression and reports malformed or unsupported frames as wire errors.

### Snapshot compression versus transport compression

- `SnapshotManager` can compress stored snapshot updates and state vectors according to its configured options and thresholds.

- `OfflineCanvasProvider` and `CrdtDeltaSyncSession` use asynchronous update compression for transport.

- A stored snapshot is decoded before its update is merged with another update or applied during recovery.

Always decode compressed payloads before passing their bytes to Yjs APIs such as `Y.applyUpdate` or `Y.mergeUpdates`.

## 9. Operational invariants

When changing this subsystem, preserve these rules:

1\. Pass the editor's existing `Y.Doc` into the provider and snapshot manager; do not silently create a second document inside either component.

2\. Apply recovered baselines and deltas to the manager's retained document.

3\. Treat `Y.mergeUpdates` as an update-byte operation, not a document-instance operation.

4\. Persist the replacement snapshot before deleting deltas represented by it.

5\. Keep delta sequence boundaries so updates arriving during asynchronous compaction are not accidentally retired.

6\. Preserve GC read/write lock coordination around delta replay and deletion.

7\. Verify checksums before applying recovered data; do not apply a corrupt delta.

8\. Decode compressed bytes before handing updates to Yjs.

9\. Keep offline journal compaction distinct from snapshot compaction.

10\. Do not infer shared in-memory state across tabs from tests that demonstrate synchronization between separate documents.

## 10. Relevant implementation and regression tests

Implementation:

- `src/lib/crdt/snapshotManager.ts`

- `src/lib/crdt/canvasProvider.ts`

- `src/lib/crdt/yjsCompression.ts`

- Monaco collaborative editor component (editor document/provider wiring)

Regression coverage:

- `src/__tests__/crdt/yjsSingleInstanceSync.test.ts`

- Snapshot manager tests

- Snapshot manager compression tests

- Canvas provider tests

- Canvas provider compaction tests

- `src/__tests__/lib/crdt/crdtDeltaCompactionThreshold.test.ts`

---

## 11. Threshold-Based Delta Compaction & Bounded Undo History (#11036)

To prevent unbounded delta accumulation and memory growth during long-running collaborative sessions, `src/lib/crdt/snapshotManager.ts` and `src/lib/crdt/yjsCompression.ts` enforce explicit compaction triggers, payload size bounds, and undo-history caps.

### Compaction Triggers & Defaults (`src/lib/crdt/snapshotManager.ts`)

| Constant / Option               | Default             | Scope                              | Behavior                                                                                                                             |
| :------------------------------ | :------------------ | :--------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| `DEFAULT_SNAPSHOT_OP_THRESHOLD` | `500`               | `SnapshotManager` (`opThreshold`)  | Triggers snapshot compaction after 500 transactions (alongside a 10-minute checkpoint interval), guarded by `AsyncRWLock` (`#9166`). |
| `compressionThresholdBytes`     | `256` bytes         | `SnapshotManager`                  | Minimum byte size before snapshot payloads are compressed.                                                                           |
| `maxDeltaCount`                 | `25`                | `compactDeltaUpdatesWithThreshold` | Compacts when `deltas.length > maxDeltaCount`.                                                                                       |
| `maxTotalBytes`                 | `64 * 1024` (64 KB) | `compactDeltaUpdatesWithThreshold` | Compacts when `beforeBytes > maxTotalBytes`.                                                                                         |
| `maxUndoHistory`                | `10`                | `compactDeltaUpdatesWithThreshold` | Maximum number of trailing delta entries retained for undo after compaction (clamped with `Math.max(0, ...)`).                       |

`compactDeltaUpdatesWithThreshold(deltas, options)` evaluates:

```ts
shouldCompact = deltas.length > maxDeltaCount || beforeBytes > maxTotalBytes;
```

When triggered, it merges all deltas into a single update via `Y.mergeUpdates(deltas)` and slices the undo history to the most recent `maxUndoHistory` entries (`maxUndoHistory === 0 ? [] : deltas.slice(Math.max(0, deltas.length - maxUndoHistory))`), returning `{ compacted, mergedUpdate, retainedHistory, beforeBytes, afterBytes }`.

At the provider layer, `OfflineCanvasProvider` configures `entryThreshold` (e.g., `5`), `byteThreshold` (e.g., `64 * 1024`), and an `undoManager`, exposing `getCompactionStats()` with `{ compactedCount, lastCompactedBytes, undoDepth }`.

### Compression & Memory Bounds (`src/lib/crdt/yjsCompression.ts`)

| Constant / Option        | Value                      | Purpose                                                                                                                                                                                                            |
| :----------------------- | :------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MIN_COMPRESSIBLE_BYTES` | `512` bytes                | Payloads `<= 512` bytes bypass stream compression (`CompressionStream('br' \| 'deflate-raw')`) where framing overhead outweighs gains; synchronous LZ77 skips payloads `< 16` bytes and uses `WINDOW_SIZE = 2048`. |
| `MAX_UNCOMPRESSED_BYTES` | `10 * 1024 * 1024` (10 MB) | Upper bound on uncompressed input payloads.                                                                                                                                                                        |
| `MAX_DECODED_BYTES`      | `10 * 1024 * 1024` (10 MB) | Upper bound on decompressed output to guard against decompression bombs and unbounded memory allocation.                                                                                                           |
| `windowMs`               | `400` ms                   | Default debounce window for `createYjsUpdateBatcher(options)`.                                                                                                                                                     |
| `maxPendingBytes`        | `64 * 1024` (64 KB)        | Buffer cap for `createYjsUpdateBatcher(options)`; flushes merged updates via `Y.mergeUpdates(batch)` as soon as `pendingBytes >= maxPendingBytes` or when `windowMs` expires.                                      |
