/**
 * syncQueue.ts
 *
 * Implements persistent Background Sync Queue with IndexedDB storage for offline
 * desk check-ins via ServiceWorker SyncManager (#7427).
 *
 * Requirements:
 * - Register SyncManager tag ('nomad-checkin-sync') when check-in is initiated offline.
 * - Store pending check-in payloads (including cryptographically signed timestamp, seat ID, and client nonce)
 *   in IndexedDB under the 'pendingCheckins' object store.
 * - Listen to the sync event in ServiceWorker and replay queued requests with idempotency keys.
 * - Dispatch BroadcastChannel notifications to the client UI once background sync completes.
 */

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
 * Creates a cryptographic HMAC-SHA256 signature over (seatId, timestamp, nonce)
 * to verify authenticity and integrity of offline check-in payloads.
 */
export function signCheckinTimestamp(
  seatId: string,
  timestamp: number,
  nonce: string,
  secretKey: string = "worksphere-nomad-secret-v1",
): string {
  const payload = `${seatId}:${timestamp}:${nonce}`;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const cryptoModule = require("crypto");
    if (cryptoModule && typeof cryptoModule.createHmac === "function") {
      const hmac = cryptoModule.createHmac("sha256", secretKey);
      hmac.update(payload);
      return hmac.digest("hex");
    }
  } catch {
    // require("crypto") not available
  }

  // Never fallback to insecure DJB2 hash
  throw new Error("Cryptographic signing requires Node crypto or Web Crypto; insecure fallback disabled.");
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
        await (registration as any).sync.register(tag);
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

  // Register SyncManager tag with Service Worker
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

export interface ReplayOptions {
  endpoint?: string;
  fetchFn?: typeof fetch;
  dbName?: string;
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

      // 200..299: Success
      // 409 Conflict: Server already processed this check-in idempotently
      if (response.ok || response.status === 409) {
        await deletePendingCheckin(item.id, dbName);
        synced.push({ ...item, status: "synced" });
      } else if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      ) {
        // Unrecoverable client error — remove or mark failed
        await deletePendingCheckin(item.id, dbName);
        failed.push({ ...item, status: "failed" });
      } else {
        // Transient error (5xx, 429, 408) — increment retry and leave in queue
        item.retryCount = (item.retryCount || 0) + 1;
        item.status = "pending";
        await updatePendingCheckin(item, dbName);
        failed.push(item);
      }
    } catch {
      // Network failure / still offline
      item.retryCount = (item.retryCount || 0) + 1;
      item.status = "pending";
      await updatePendingCheckin(item, dbName);
      failed.push(item);
    }
  }

  // Dispatch BroadcastChannel notification to the client UI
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


export interface ReplayNonceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface PasscardVerificationOptions {
  secretKey?: string;
  maxPastSkewMs?: number;
  maxFutureSkewMs?: number;
  nonceTtlMs?: number;
  nowFn?: () => number;
  /** Optional persistent storage adapter for surviving reloads/restarts. */
  storage?: ReplayNonceStorage;
  /** Key used when persisting replay nonces to `storage` / `localStorage`. */
  storageKey?: string;
  /** Persist consumed nonces to `localStorage` when no custom `storage` is passed. */
  persist?: boolean;
  /** Optional periodic pruning sweep interval in milliseconds (> 0 enables timer). */
  pruneIntervalMs?: number;
}

export interface PasscardVerificationInput {
  seatId: string;
  timestamp: number;
  nonce: string;
  signature: string;
}

export interface PasscardVerificationResult {
  valid: boolean;
  reason?:
    | "missing_fields"
    | "timestamp_expired"
    | "timestamp_future_skew"
    | "invalid_signature"
    | "replayed_nonce";
}

interface StoredNonceEntry {
  expiresAtMs: number;
  timestampMs: number;
}

function timingSafeEqualHex(expectedHex: string, actualHex: string): boolean {
  const a = Buffer.from(expectedHex.trim().toLowerCase(), "hex");
  const b = Buffer.from(actualHex.trim().toLowerCase(), "hex");
  if (a.length === 0 || a.length !== b.length) {
    return false;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const cryptoModule = require("crypto");
    if (cryptoModule && typeof cryptoModule.timingSafeEqual === "function") {
      return cryptoModule.timingSafeEqual(a, b);
    }
  } catch {
    // Fallback bytewise comparison below
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Verifies signed offline QR passcard check-ins using constant-time HMAC-SHA256
 * comparison, clock-skew bounds, and TTL-evicted replay-nonce tracking.
 */
export class PasscardReplayGuard {
  private readonly secretKey: string;
  private readonly maxPastSkewMs: number;
  private readonly maxFutureSkewMs: number;
  private readonly nonceTtlMs: number;
  private readonly nowFn: () => number;
  private readonly storage: ReplayNonceStorage | null;
  private readonly storageKey: string;
  private readonly seenNonces = new Map<string, StoredNonceEntry>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: PasscardVerificationOptions = {}) {
    this.secretKey = options.secretKey ?? "worksphere-nomad-secret-v1";
    this.maxPastSkewMs = options.maxPastSkewMs ?? 5 * 60 * 1000;
    this.maxFutureSkewMs = options.maxFutureSkewMs ?? 60 * 1000;
    this.nonceTtlMs = options.nonceTtlMs ?? 5 * 60 * 1000;
    this.nowFn = options.nowFn ?? Date.now;
    this.storageKey = options.storageKey ?? "worksphere:passcard:seen-nonces";
    this.storage = this.resolveStorage(options);

    this.loadPersistedNonces();
    this.pruneExpiredNonces(this.nowFn());

    if (
      typeof options.pruneIntervalMs === "number" &&
      Number.isFinite(options.pruneIntervalMs) &&
      options.pruneIntervalMs > 0
    ) {
      this.startPruningSweep(options.pruneIntervalMs);
    }
  }

  private resolveStorage(
    options: PasscardVerificationOptions,
  ): ReplayNonceStorage | null {
    if (options.storage) {
      return options.storage;
    }
    if (options.persist && typeof globalThis !== "undefined") {
      try {
        const ls = (globalThis as { localStorage?: ReplayNonceStorage })
          .localStorage;
        if (
          ls &&
          typeof ls.getItem === "function" &&
          typeof ls.setItem === "function"
        ) {
          return ls;
        }
      } catch {
        // Storage unavailable
      }
    }
    return null;
  }

  private loadPersistedNonces(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<
        string,
        number | Partial<StoredNonceEntry>
      >;
      if (!parsed || typeof parsed !== "object") return;

      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "number" && Number.isFinite(value)) {
          this.seenNonces.set(key, {
            expiresAtMs: value,
            timestampMs: value - this.nonceTtlMs,
          });
        } else if (
          value &&
          typeof value === "object" &&
          typeof value.expiresAtMs === "number" &&
          Number.isFinite(value.expiresAtMs)
        ) {
          this.seenNonces.set(key, {
            expiresAtMs: value.expiresAtMs,
            timestampMs:
              typeof value.timestampMs === "number" &&
              Number.isFinite(value.timestampMs)
                ? value.timestampMs
                : value.expiresAtMs - this.nonceTtlMs,
          });
        }
      }
    } catch {
      // Ignore corrupt persisted nonce payloads
    }
  }

  private persistNonces(): void {
    if (!this.storage) return;
    try {
      if (this.seenNonces.size === 0 && typeof this.storage.removeItem === "function") {
        this.storage.removeItem(this.storageKey);
        return;
      }
      const serialized: Record<string, StoredNonceEntry> = {};
      for (const [key, entry] of this.seenNonces.entries()) {
        serialized[key] = entry;
      }
      this.storage.setItem(this.storageKey, JSON.stringify(serialized));
    } catch {
      // Best-effort persistence (e.g. quota exceeded)
    }
  }

  public getActiveNonceCount(): number {
    return this.seenNonces.size;
  }

  public startPruningSweep(intervalMs: number = 60_000): void {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
      return;
    }
    this.stopPruningSweep();
    this.sweepTimer = setInterval(() => {
      this.pruneExpiredNonces(this.nowFn());
    }, intervalMs);
    if (
      this.sweepTimer &&
      typeof (this.sweepTimer as { unref?: () => void }).unref === "function"
    ) {
      (this.sweepTimer as { unref: () => void }).unref();
    }
  }

  public stopPruningSweep(): void {
    if (this.sweepTimer !== null) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  public destroy(): void {
    this.stopPruningSweep();
  }

  public pruneExpiredNonces(nowMs: number = this.nowFn()): number {
    let prunedCount = 0;
    for (const [key, entry] of this.seenNonces.entries()) {
      const withinSkewWindow = nowMs - entry.timestampMs <= this.maxPastSkewMs;
      if (!withinSkewWindow && nowMs >= entry.expiresAtMs) {
        this.seenNonces.delete(key);
        prunedCount += 1;
      }
    }
    if (prunedCount > 0) {
      this.persistNonces();
    }
    return prunedCount;
  }

  public verifyAndConsume(
    input: PasscardVerificationInput,
    nowMs: number = this.nowFn(),
  ): PasscardVerificationResult {
    this.pruneExpiredNonces(nowMs);

    if (
      !input.seatId ||
      !input.nonce ||
      !input.signature ||
      typeof input.timestamp !== "number" ||
      !Number.isFinite(input.timestamp)
    ) {
      return { valid: false, reason: "missing_fields" };
    }

    if (nowMs - input.timestamp > this.maxPastSkewMs) {
      return { valid: false, reason: "timestamp_expired" };
    }

    if (input.timestamp - nowMs > this.maxFutureSkewMs) {
      return { valid: false, reason: "timestamp_future_skew" };
    }

    const expectedSig = signCheckinTimestamp(
      input.seatId,
      input.timestamp,
      input.nonce,
      this.secretKey,
    );
    if (!timingSafeEqualHex(expectedSig, input.signature)) {
      return { valid: false, reason: "invalid_signature" };
    }

    const nonceKey = `${input.seatId}::${input.nonce}`;
    if (this.seenNonces.has(nonceKey)) {
      return { valid: false, reason: "replayed_nonce" };
    }

    this.seenNonces.set(nonceKey, {
      expiresAtMs: Math.max(
        nowMs + this.nonceTtlMs,
        input.timestamp + this.maxPastSkewMs + 1,
      ),
      timestampMs: input.timestamp,
    });
    this.persistNonces();
    return { valid: true };
  }
}