export const SYNC_TAG = "nomad-checkin-sync";
export const CHECKIN_STORE_NAME = "pendingCheckins";
export const CHECKIN_SYNC_BROADCAST_CHANNEL = "nomad-checkin-sync-channel";
export const DEFAULT_OFFLINE_DB_NAME = "worksphere-offline";
export const DEFAULT_OFFLINE_DB_VERSION = 9;

export * from "./deviceAttestation";
import { openDatabaseWithMigration } from "./migrationCoordinator";
import { worksphereOfflineRegistry } from "./migrations/migrationRegistry";

export interface CheckinPayload {
  seatId: string;
  venueId?: string;
  userId?: string;
  timestamp?: number;
  clientNonce?: string;
  signedTimestamp?: string;
  idempotencyKey?: string;
  status?: "pending" | "processing" | "synced" | "failed";
  retryCount?: number;
  createdAt?: number;
  metadata?: Record<string, unknown>;
  deviceId?: string;
  protocolVersion?: number;
  signature?: string;
}

export interface StoredCheckin {
  id: string;
  seatId: string;
  venueId?: string;
  userId?: string;
  timestamp: number;
  clientNonce: string;
  signedTimestamp: string;
  idempotencyKey: string;
  status: "pending" | "processing" | "synced" | "failed";
  retryCount: number;
  createdAt: number;
  metadata?: Record<string, unknown>;
  deviceId?: string;
  protocolVersion?: number;
  signature?: string;
}

export interface ReplayResult {
  synced: StoredCheckin[];
  failed: StoredCheckin[];
  totalProcessed: number;
}

export interface ReplayOptions {
  endpoint?: string;
  fetchFn?: typeof fetch;
  dbName?: string;
}

/**
 * Generates a unique client-side nonce for replay attack prevention.
 */
export function generateClientNonce(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return (
    Math.random().toString(36).substring(2, 15) + "_" + Date.now().toString(36)
  );
}

/**
 * Generates a deterministic idempotency key for preventing duplicate server check-ins.
 */
export function generateIdempotencyKey(
  seatId: string,
  timestamp: number,
  nonce: string,
): string {
  return `checkin_${seatId}_${timestamp}_${nonce}`;
}

/**
 * Registers a Background Sync tag with the ServiceWorker SyncManager.
 */
export async function registerBackgroundSync(
  tag: string = SYNC_TAG,
): Promise<boolean> {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registration = await navigator.serviceWorker.ready;
      if (registration && "sync" in registration) {
        await (
          registration as ServiceWorkerRegistration & {
            sync: { register: (syncTag: string) => Promise<void> };
          }
        ).sync.register(tag);
        return true;
      }
    } catch (err) {
      console.warn("[SyncQueue] SyncManager tag registration failed:", err);
    }
  }
  return false;
}

/**
 * Opens or upgrades the IndexedDB instance ensuring the 'pendingCheckins' object store exists.
 */
export async function openCheckinDB(
  dbName: string = DEFAULT_OFFLINE_DB_NAME,
  version: number = DEFAULT_OFFLINE_DB_VERSION,
): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }

  if (dbName === DEFAULT_OFFLINE_DB_NAME) {
    return openDatabaseWithMigration(dbName, {
      targetVersion: version,
    });
  }

  return openDatabaseWithMigration(
    {
      ...worksphereOfflineRegistry,
      dbName,
      currentVersion: version,
    },
    {
      targetVersion: version,
    },
  );
}

/**
 * Enqueues a check-in payload into IndexedDB and triggers SyncManager registration.
 */
export async function enqueueCheckin(
  payload: CheckinPayload,
  dbName: string = DEFAULT_OFFLINE_DB_NAME,
): Promise<StoredCheckin> {
  if (!payload.seatId) {
    throw new Error("seatId is required for check-in");
  }

  const timestamp = payload.timestamp ?? Date.now();
  const clientNonce = payload.clientNonce ?? generateClientNonce();
  const signedTimestamp =
    payload.signedTimestamp ??
    signCheckinTimestamp(payload.seatId, timestamp, clientNonce);
  const idempotencyKey =
    payload.idempotencyKey ??
    generateIdempotencyKey(payload.seatId, timestamp, clientNonce);
  const id = payload.idempotencyKey ?? idempotencyKey;

  const storedItem: StoredCheckin = {
    id,
    seatId: payload.seatId,
    venueId: payload.venueId,
    userId: payload.userId,
    timestamp,
    clientNonce,
    signedTimestamp,
    idempotencyKey,
    status: payload.status ?? "pending",
    retryCount: payload.retryCount ?? 0,
    createdAt: payload.createdAt ?? Date.now(),
    metadata: payload.metadata,
    deviceId: payload.deviceId ?? "device_default",
    protocolVersion: payload.protocolVersion ?? 2,
    signature: payload.signature ?? signedTimestamp,
  };

  const db = await openCheckinDB(dbName);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CHECKIN_STORE_NAME, "readwrite");
    const store = tx.objectStore(CHECKIN_STORE_NAME);
    const putReq = store.put(storedItem);

    putReq.onsuccess = () => resolve();
    putReq.onerror = () => reject(putReq.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });

  await registerBackgroundSync(SYNC_TAG);

  return storedItem;
}

/**
 * Retrieves all stored check-ins from IndexedDB.
 */
export async function getPendingCheckins(
  dbName: string = DEFAULT_OFFLINE_DB_NAME,
): Promise<StoredCheckin[]> {
  const db = await openCheckinDB(dbName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKIN_STORE_NAME, "readonly");
    const store = tx.objectStore(CHECKIN_STORE_NAME);
    const getReq = store.getAll();

    getReq.onsuccess = () => {
      db.close();
      resolve(getReq.result || []);
    };
    getReq.onerror = () => {
      db.close();
      reject(getReq.error);
    };
  });
}

/**
 * Removes a synced check-in from the IndexedDB queue by ID.
 */
export async function deletePendingCheckin(
  id: string,
  dbName: string = DEFAULT_OFFLINE_DB_NAME,
): Promise<void> {
  const db = await openCheckinDB(dbName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKIN_STORE_NAME, "readwrite");
    const store = tx.objectStore(CHECKIN_STORE_NAME);
    const delReq = store.delete(id);

    delReq.onsuccess = () => resolve();
    delReq.onerror = () => reject(delReq.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * Updates a check-in in IndexedDB (e.g. after retry attempt).
 */
export async function updatePendingCheckin(
  item: StoredCheckin,
  dbName: string = DEFAULT_OFFLINE_DB_NAME,
): Promise<void> {
  const db = await openCheckinDB(dbName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKIN_STORE_NAME, "readwrite");
    const store = tx.objectStore(CHECKIN_STORE_NAME);
    const putReq = store.put(item);

    putReq.onsuccess = () => resolve();
    putReq.onerror = () => reject(putReq.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * Clears all pending check-ins from IndexedDB.
 */
export async function clearPendingCheckins(
  dbName: string = DEFAULT_OFFLINE_DB_NAME,
): Promise<void> {
  const db = await openCheckinDB(dbName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKIN_STORE_NAME, "readwrite");
    const store = tx.objectStore(CHECKIN_STORE_NAME);
    const clearReq = store.clear();

    clearReq.onsuccess = () => resolve();
    clearReq.onerror = () => reject(clearReq.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * Drains the background sync queue by sending queued requests to the server with
 * idempotency keys, updating IndexedDB, and broadcasting notifications to the client UI.
 */
export async function replayCheckinQueue(
  options: ReplayOptions = {},
): Promise<ReplayResult> {
  const dbName = options.dbName ?? DEFAULT_OFFLINE_DB_NAME;
  const endpoint = options.endpoint ?? "/api/checkin";
  const fetchFn =
    options.fetchFn ?? (typeof fetch !== "undefined" ? fetch : undefined);

  const pending = await getPendingCheckins(dbName);
  const synced: StoredCheckin[] = [];
  const failed: StoredCheckin[] = [];

  for (const item of pending) {
    if (!fetchFn) {
      failed.push(item);
      continue;
    }

    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": item.idempotencyKey,
          "X-Client-Nonce": item.clientNonce,
          "X-Signed-Timestamp": item.signedTimestamp,
          "X-Device-Id": item.deviceId || "device_default",
          "X-Protocol-Version": String(item.protocolVersion || 2),
        },
        body: JSON.stringify({
          seatId: item.seatId,
          venueId: item.venueId,
          userId: item.userId,
          timestamp: item.timestamp,
          clientNonce: item.clientNonce,
          signedTimestamp: item.signedTimestamp,
          idempotencyKey: item.idempotencyKey,
          deviceId: item.deviceId || "device_default",
          protocolVersion: item.protocolVersion || 2,
          signature: item.signature ?? item.signedTimestamp,
        }),
      });

      if (response.ok || response.status === 409) {
        await deletePendingCheckin(item.id, dbName);
        synced.push({ ...item, status: "synced" });
      } else if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      ) {
        await deletePendingCheckin(item.id, dbName);
        failed.push({ ...item, status: "failed" });
      } else {
        item.retryCount = (item.retryCount || 0) + 1;
        item.status = "pending";
        await updatePendingCheckin(item, dbName);
        failed.push(item);
      }
    } catch {
      item.retryCount = (item.retryCount || 0) + 1;
      item.status = "pending";
      await updatePendingCheckin(item, dbName);
      failed.push(item);
    }
  }

  const broadcastNotification = {
    type: "NOMAD_CHECKIN_SYNC_COMPLETE",
    tag: SYNC_TAG,
    syncedCount: synced.length,
    failedCount: failed.length,
    totalProcessed: pending.length,
    synced,
    timestamp: Date.now(),
  };

  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(CHECKIN_SYNC_BROADCAST_CHANNEL);
      channel.postMessage(broadcastNotification);
      channel.close();
    } catch (err) {
      console.warn("[SyncQueue] BroadcastChannel notification error:", err);
    }
  }

  return {
    synced,
    failed,
    totalProcessed: pending.length,
  };
}

export interface HybridLogicalClock {
  /** Physical wall-clock milliseconds */
  wallTimeMs: number;
  /** Logical counter incremented on same-millisecond events */
  logical: number;
  /** Unique client/node identifier for deterministic tie-breaking */
  nodeId: string;
}

export interface OfflineQueuedMutation<TPayload = unknown> {
  id: string;
  /** Strictly increasing per-session monotonic sequence number */
  sequence: number;
  /** Hybrid Logical Clock timestamp (serialized or structured) */
  hlcTimestamp: string;
  entityType: 'booking' | 'note' | 'presence' | 'review';
  entityId: string;
  operation: 'CREATE' | 'UPDATE' | 'DELETE';
  payload: TPayload;
  retryCount: number;
  createdAtMs: number;
}

export interface ReplayExecutionResult {
  replayedIds: string[];
  failedIds: string[];
}

/**
 * Formats a Hybrid Logical Clock tuple into a lexicographically sortable canonical string:
 * `<16-digit zero-padded wallTimeMs>:<6-digit zero-padded logical>:<nodeId>`
 */
export function formatHlcTimestamp(clock: HybridLogicalClock): string {
  const safeWall = Math.max(0, Math.floor(clock.wallTimeMs));
  const safeLogical = Math.max(0, Math.floor(clock.logical));
  const wallPart = String(safeWall).padStart(16, '0');
  const logicalPart = String(safeLogical).padStart(6, '0');
  return `${wallPart}:${logicalPart}:${clock.nodeId}`;
}

/**
 * Parses a canonical HLC timestamp string (`wallTimeMs:logical:nodeId`) into structured parts.
 * Falls back safely if a raw ISO or numeric timestamp string is encountered.
 */
export function parseHlcTimestamp(rawHlc: string): HybridLogicalClock {
  const parts = rawHlc.split(':');
  if (parts.length >= 3) {
    const wallTimeMs = Number(parts[0]);
    const logical = Number(parts[1]);
    const nodeId = parts.slice(2).join(':');
    if (Number.isFinite(wallTimeMs) && Number.isFinite(logical)) {
      return { wallTimeMs, logical, nodeId };
    }
  }

  const numericFallback = Number(rawHlc);
  if (Number.isFinite(numericFallback)) {
    return { wallTimeMs: numericFallback, logical: 0, nodeId: '' };
  }

  const parsedDate = Date.parse(rawHlc);
  return {
    wallTimeMs: Number.isFinite(parsedDate) ? parsedDate : 0,
    logical: 0,
    nodeId: rawHlc,
  };
}

/**
 * Compares two Hybrid Logical Clock timestamps causally:
 * 1. Physical `wallTimeMs` ascending
 * 2. Logical counter `logical` ascending
 * 3. `nodeId` lexicographically ascending
 */
export function compareHlcTimestamps(aRaw: string, bRaw: string): number {
  const a = parseHlcTimestamp(aRaw);
  const b = parseHlcTimestamp(bRaw);

  if (a.wallTimeMs !== b.wallTimeMs) {
    return a.wallTimeMs - b.wallTimeMs;
  }
  if (a.logical !== b.logical) {
    return a.logical - b.logical;
  }
  return a.nodeId.localeCompare(b.nodeId);
}

/**
 * Comparator enforcing strict causal replay order for offline mutations:
 * 1. Monotonic `sequence` ascending
 * 2. Hybrid Logical Clock `hlcTimestamp` ascending
 * 3. Mutation `id` lexicographically ascending
 */
export function compareQueuedMutations(
  a: Pick<OfflineQueuedMutation, 'sequence' | 'hlcTimestamp' | 'id'>,
  b: Pick<OfflineQueuedMutation, 'sequence' | 'hlcTimestamp' | 'id'>
): number {
  if (a.sequence !== b.sequence) {
    return a.sequence - b.sequence;
  }

  const hlcOrder = compareHlcTimestamps(a.hlcTimestamp, b.hlcTimestamp);
  if (hlcOrder !== 0) {
    return hlcOrder;
  }

  return a.id.localeCompare(b.id);
}

/**
 * Returns a new array of pending mutations sorted deterministically by
 * monotonic `sequence` + `hlcTimestamp` without mutating the input array.
 */
export function sortPendingMutationsForReplay<T>(
  mutations: ReadonlyArray<OfflineQueuedMutation<T>>
): OfflineQueuedMutation<T>[] {
  return [...mutations].sort(compareQueuedMutations);
}

/**
 * Offline mutation queue with Hybrid Logical Clock generation and deterministic
 * monotonic sequence + HLC replay ordering.
 */
export class OfflineSyncQueue<TPayload = unknown> {
  private readonly nodeId: string;
  private readonly nowFn: () => number;
  private readonly items = new Map<string, OfflineQueuedMutation<TPayload>>();

  private sequenceCounter = 0;
  private lastWallTimeMs = 0;
  private logicalCounter = 0;

  constructor(options: { nodeId?: string; nowFn?: () => number } = {}) {
    this.nodeId = options.nodeId ?? 'client-local';
    this.nowFn = options.nowFn ?? Date.now;
  }

  public get size(): number {
    return this.items.size;
  }

  /**
   * Advances the local Hybrid Logical Clock and issues the next monotonic timestamp.
   */
  public tickHlc(remoteHlcRaw?: string): string {
    const physicalNow = this.nowFn();
    const remote = remoteHlcRaw ? parseHlcTimestamp(remoteHlcRaw) : null;

    const maxWall = Math.max(
      this.lastWallTimeMs,
      physicalNow,
      remote ? remote.wallTimeMs : 0
    );

    if (maxWall === this.lastWallTimeMs && remote && maxWall === remote.wallTimeMs) {
      this.logicalCounter = Math.max(this.logicalCounter, remote.logical) + 1;
    } else if (maxWall === this.lastWallTimeMs) {
      this.logicalCounter += 1;
    } else if (remote && maxWall === remote.wallTimeMs) {
      this.logicalCounter = remote.logical + 1;
    } else {
      this.logicalCounter = 0;
    }

    this.lastWallTimeMs = maxWall;

    return formatHlcTimestamp({
      wallTimeMs: this.lastWallTimeMs,
      logical: this.logicalCounter,
      nodeId: this.nodeId,
    });
  }

  /**
   * Enqueues a new local mutation or hydrates an out-of-order persisted record
   * (e.g. loaded from IndexedDB storage).
   */
  public enqueue(
    input: Omit<
      OfflineQueuedMutation<TPayload>,
      'sequence' | 'hlcTimestamp' | 'retryCount' | 'createdAtMs'
    > & {
      sequence?: number;
      hlcTimestamp?: string;
      retryCount?: number;
      createdAtMs?: number;
    }
  ): OfflineQueuedMutation<TPayload> {
    const assignedSequence =
      typeof input.sequence === 'number' && Number.isFinite(input.sequence)
        ? input.sequence
        : ++this.sequenceCounter;

    if (assignedSequence > this.sequenceCounter) {
      this.sequenceCounter = assignedSequence;
    }

    const assignedHlc = input.hlcTimestamp ?? this.tickHlc();
    const record: OfflineQueuedMutation<TPayload> = {
      id: input.id,
      sequence: assignedSequence,
      hlcTimestamp: assignedHlc,
      entityType: input.entityType,
      entityId: input.entityId,
      operation: input.operation,
      payload: input.payload,
      retryCount: input.retryCount ?? 0,
      createdAtMs: input.createdAtMs ?? this.nowFn(),
    };

    this.items.set(record.id, record);
    return record;
  }

  /**
   * Returns all pending mutations sorted by monotonic `sequence` + `hlcTimestamp`.
   */
  public getSortedPending(): OfflineQueuedMutation<TPayload>[] {
    return sortPendingMutationsForReplay(Array.from(this.items.values()));
  }

  /**
   * Replays all queued mutations strictly in sorted `(sequence, hlcTimestamp)` order,
   * removing acknowledged entries and retaining failed ones for subsequent retry.
   */
  public async replayAll(
    executor: (mutation: OfflineQueuedMutation<TPayload>) => Promise<void>
  ): Promise<ReplayExecutionResult> {
    const orderedMutations = this.getSortedPending();
    const replayedIds: string[] = [];
    const failedIds: string[] = [];

    for (const mutation of orderedMutations) {
      try {
        await executor(mutation);
        this.items.delete(mutation.id);
        replayedIds.push(mutation.id);
      } catch {
        mutation.retryCount += 1;
        this.items.set(mutation.id, mutation);
        failedIds.push(mutation.id);
      }
    }

    return { replayedIds, failedIds };
  }
}

// ---------------------------------------------------------------------------
// QR Passcard Replay Guard
// ---------------------------------------------------------------------------

import { createHmac } from 'crypto';

/**
 * Produces a hex HMAC-SHA256 signature for a check-in event.
 * Message format: `<seatId>:<timestamp>:<nonce>`
 */
export function signCheckinTimestamp(
  seatId: string,
  timestamp: number,
  nonce: string,
  secretKey: string = 'worksphere-nomad-secret-v1',
): string {
  return createHmac('sha256', secretKey)
    .update(`${seatId}:${timestamp}:${nonce}`)
    .digest('hex');
}

export interface ReplayNonceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PasscardScan {
  seatId: string;
  timestamp: number;
  nonce: string;
  signature: string;
}

export type PasscardVerifyResult =
  | { valid: true }
  | { valid: false; reason: 'invalid_signature' | 'timestamp_expired' | 'timestamp_future_skew' | 'replayed_nonce' };

interface NonceRecord {
  /** Unix ms when this nonce was first seen (= the scan timestamp) */
  seenAt: number;
}

export interface PasscardReplayGuardOptions {
  secretKey: string;
  /** Maximum ms a passcard timestamp may be in the past. */
  maxPastSkewMs: number;
  /** Maximum ms a passcard timestamp may be in the future. */
  maxFutureSkewMs: number;
  /**
   * How long a consumed nonce is kept in memory before being eligible for
   * pruning. Defaults to `maxPastSkewMs`. Must be >= maxPastSkewMs to prevent
   * replay attacks within the skew window.
   */
  nonceTtlMs?: number;
  /** Injectable clock for testing. Defaults to `Date.now`. */
  nowFn?: () => number;
  /** Optional persistent storage for cross-reload nonce protection. */
  storage?: ReplayNonceStorage;
  /** Key used when writing to `storage`. */
  storageKey?: string;
  /** If set, runs `pruneExpiredNonces` on this interval (ms). */
  pruneIntervalMs?: number;
}

/**
 * Guards against QR passcard replay attacks by:
 * 1. Verifying the HMAC-SHA256 signature of each scan.
 * 2. Rejecting timestamps outside the configurable skew window.
 * 3. Tracking consumed nonces and refusing duplicates until they expire.
 *
 * The `maxPastSkewMs` / `maxFutureSkewMs` parameters allow per-venue security
 * tiers: tighter windows for high-security venues, looser ones for low-latency
 * environments.
 */
export class PasscardReplayGuard {
  private readonly secretKey: string;
  private readonly maxPastSkewMs: number;
  private readonly maxFutureSkewMs: number;
  private readonly nonceTtlMs: number;
  private readonly nowFn: () => number;
  private readonly storage: ReplayNonceStorage | null;
  private readonly storageKey: string;
  private readonly nonces = new Map<string, NonceRecord>();
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: PasscardReplayGuardOptions) {
    this.secretKey = options.secretKey;
    this.maxPastSkewMs = options.maxPastSkewMs;
    this.maxFutureSkewMs = options.maxFutureSkewMs;
    this.nonceTtlMs = options.nonceTtlMs ?? options.maxPastSkewMs;
    this.nowFn = options.nowFn ?? Date.now;
    this.storage = options.storage ?? null;
    this.storageKey = options.storageKey ?? 'passcard-replay-nonces';

    this._loadFromStorage();

    if (options.pruneIntervalMs != null && options.pruneIntervalMs > 0) {
      this.pruneTimer = setInterval(
        () => this.pruneExpiredNonces(this.nowFn()),
        options.pruneIntervalMs,
      );
    }
  }

  verifyAndConsume(scan: PasscardScan): PasscardVerifyResult {
    const now = this.nowFn();
    const { seatId, timestamp, nonce, signature } = scan;

    // 1. Signature check
    const expected = signCheckinTimestamp(seatId, timestamp, nonce, this.secretKey);
    if (expected !== signature) {
      return { valid: false, reason: 'invalid_signature' };
    }

    // 2. Timestamp window check
    if (now - timestamp > this.maxPastSkewMs) {
      return { valid: false, reason: 'timestamp_expired' };
    }
    if (timestamp - now > this.maxFutureSkewMs) {
      return { valid: false, reason: 'timestamp_future_skew' };
    }

    // 3. Replay check
    const key = `${seatId}::${nonce}`;
    if (this.nonces.has(key)) {
      return { valid: false, reason: 'replayed_nonce' };
    }

    this.nonces.set(key, { seenAt: timestamp });
    this._persistToStorage();

    return { valid: true };
  }

  /**
   * Prunes nonces that are beyond both `nonceTtlMs` AND `maxPastSkewMs` from
   * `atMs`, meaning replaying them would already be caught by the timestamp check.
   * Returns the number of entries removed.
   */
  pruneExpiredNonces(atMs: number): number {
    const cutoff = atMs - Math.max(this.nonceTtlMs, this.maxPastSkewMs);
    let pruned = 0;
    for (const [key, record] of this.nonces) {
      if (record.seenAt < cutoff) {
        this.nonces.delete(key);
        pruned++;
      }
    }
    if (pruned > 0) {
      this._persistToStorage();
    }
    return pruned;
  }

  getActiveNonceCount(): number {
    return this.nonces.size;
  }

  /** Stops the periodic prune timer. Call when the guard is no longer needed. */
  destroy(): void {
    if (this.pruneTimer !== null) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
  }

  private _loadFromStorage(): void {
    if (!this.storage) return;
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return;
    try {
      const parsed: Record<string, number> = JSON.parse(raw);
      const now = this.nowFn();
      const cutoff = now - Math.max(this.nonceTtlMs, this.maxPastSkewMs);
      let hadStale = false;
      for (const [key, seenAt] of Object.entries(parsed)) {
        if (typeof seenAt === 'number' && seenAt >= cutoff) {
          this.nonces.set(key, { seenAt });
        } else {
          hadStale = true;
        }
      }
      if (hadStale) {
        this._persistToStorage();
      }
    } catch {
      // corrupt storage — ignore and start fresh
    }
  }

  private _persistToStorage(): void {
    if (!this.storage) return;
    if (this.nonces.size === 0) {
      this.storage.removeItem(this.storageKey);
      return;
    }
    const obj: Record<string, number> = {};
    for (const [key, record] of this.nonces) {
      obj[key] = record.seenAt;
    }
    this.storage.setItem(this.storageKey, JSON.stringify(obj));
  }
}
