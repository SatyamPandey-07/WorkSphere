/** Generates a canonical 128-bit lowercase hexadecimal replay nonce. */
export function generateClientNonce(): string {
  const cryptoProvider = globalThis.crypto;
  if (cryptoProvider && typeof cryptoProvider.getRandomValues === "function") {
    const bytes = cryptoProvider.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const cryptoModule = require("crypto");
    if (typeof cryptoModule.randomBytes === "function") {
      return cryptoModule.randomBytes(16).toString("hex");
    }
  } catch {
    // A secure nonce cannot be generated in this environment.
  }

  throw new Error(
    "Cryptographic randomness is required to generate a passcard nonce.",
  );
}

/** Signs the canonical seat, timestamp, and nonce tuple with HMAC-SHA256. */
export function signCheckinTimestamp(
  seatId: string,
  timestamp: number,
  nonce: string,
  secretKey = "worksphere-nomad-secret-v1",
): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cryptoModule = require("crypto");
  return cryptoModule
    .createHmac("sha256", secretKey)
    .update(`${seatId}:${timestamp}:${nonce}`)
    .digest("hex");
}

const PASSCARD_NONCE_PATTERN = /^[0-9a-f]{32}$/;

function isValidPasscardNonce(nonce: string): boolean {
  return PASSCARD_NONCE_PATTERN.test(nonce);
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
    | "malformed_nonce"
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
      if (
        this.seenNonces.size === 0 &&
        typeof this.storage.removeItem === "function"
      ) {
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
      typeof input.nonce !== "string" ||
      !input.signature ||
      typeof input.timestamp !== "number" ||
      !Number.isFinite(input.timestamp)
    ) {
      return { valid: false, reason: "missing_fields" };
    }

    if (!isValidPasscardNonce(input.nonce)) {
      return { valid: false, reason: "malformed_nonce" };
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
