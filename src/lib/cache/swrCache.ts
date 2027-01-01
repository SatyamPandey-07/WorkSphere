export interface SwrCacheEntry<T> {
  value: T;
  expiresAt: number;
  staleUntil: number;
}

export interface SwrCacheOptions {
  /** Freshness TTL in milliseconds. */
  ttlMs: number;
  /** Maximum additional window after ttlMs during which stale values may be served on error. */
  staleIfErrorMs?: number;
  /** Injectable clock for deterministic unit testing. */
  now?: () => number;
}

export interface SwrBackingStore {
  get<T>(key: string): Promise<SwrCacheEntry<T> | null>;
  set<T>(key: string, entry: SwrCacheEntry<T>): Promise<void>;
}

/**
 * In-memory default backing store when no external Redis adapter is supplied.
 */
export class InMemorySwrStore implements SwrBackingStore {
  private readonly store = new Map<string, SwrCacheEntry<unknown>>();

  async get<T>(key: string): Promise<SwrCacheEntry<T> | null> {
    return (this.store.get(key) as SwrCacheEntry<T> | undefined) ?? null;
  }

  async set<T>(key: string, entry: SwrCacheEntry<T>): Promise<void> {
    this.store.set(key, entry);
  }

  clear(): void {
    this.store.clear();
  }
}

/**
 * Stale-While-Revalidate cache with per-key singleflight request coalescing
 * and bounded stale-if-error fallback for transient Redis or origin loader failures.
 */
export class SwrCache {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly store: SwrBackingStore;
  private readonly now: () => number;

  constructor(
    store: SwrBackingStore = new InMemorySwrStore(),
    now: () => number = () => Date.now(),
  ) {
    this.store = store;
    this.now = now;
  }

  async getOrLoad<T>(
    key: string,
    loader: () => Promise<T>,
    options: SwrCacheOptions,
  ): Promise<T> {
    const now = options.now ? options.now() : this.now();
    const staleIfErrorMs = options.staleIfErrorMs ?? 0;

    let cached: SwrCacheEntry<T> | null = null;
    try {
      cached = await this.store.get<T>(key);
    } catch {
      // Transient store read failure: fall through to singleflight origin load.
      cached = null;
    }

    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const existingFlight = this.inFlight.get(key) as Promise<T> | undefined;
    if (existingFlight) {
      return existingFlight;
    }

    const flightPromise = (async (): Promise<T> => {
      try {
        const value = await loader();
        const ts = options.now ? options.now() : this.now();
        const entry: SwrCacheEntry<T> = {
          value,
          expiresAt: ts + options.ttlMs,
          staleUntil: ts + options.ttlMs + staleIfErrorMs,
        };
        try {
          await this.store.set(key, entry);
        } catch {
          // Ignore transient store write failures so callers still receive fresh data.
        }
        return value;
      } catch (error) {
        const ts = options.now ? options.now() : this.now();
        if (cached && cached.staleUntil >= ts) {
          return cached.value;
        }
        throw error;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, flightPromise);
    return flightPromise;
  }

  getInFlightCount(): number {
    return this.inFlight.size;
  }
}

export const defaultSwrCache = new SwrCache();
