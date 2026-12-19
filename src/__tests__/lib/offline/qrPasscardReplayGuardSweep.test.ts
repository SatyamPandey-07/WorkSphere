import {
  PasscardReplayGuard,
  ReplayNonceStorage,
  signCheckinTimestamp,
} from "@/lib/offline/syncQueue";

function createMemoryStorage(): ReplayNonceStorage & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

describe("PasscardReplayGuard persistent replay-nonce pruning sweep", () => {
  const secret = "test-passcard-sweep-secret";

  afterEach(() => {
    jest.useRealTimers();
  });

  it("preserves active nonces within the skew window even when nonceTtlMs is shorter", () => {
    let now = 1_700_000_000_000;
    const storage = createMemoryStorage();
    const guard = new PasscardReplayGuard({
      secretKey: secret,
      maxPastSkewMs: 60_000,
      maxFutureSkewMs: 15_000,
      nonceTtlMs: 10_000,
      nowFn: () => now,
      storage,
      storageKey: "test-nonces-skew",
    });

    const signedAt = now;
    const nonce = "55555555555555555555555555555555";
    const sig = signCheckinTimestamp("seat-S1", signedAt, nonce, secret);
    expect(
      guard.verifyAndConsume({
        seatId: "seat-S1",
        timestamp: signedAt,
        nonce,
        signature: sig,
      }),
    ).toEqual({ valid: true });

    // Advance past nonceTtlMs (10s) but still inside maxPastSkewMs (60s)
    now += 30_000;
    expect(guard.pruneExpiredNonces(now)).toBe(0);
    expect(guard.getActiveNonceCount()).toBe(1);

    // Replaying the same passcard within the skew window must still be rejected
    expect(
      guard.verifyAndConsume({
        seatId: "seat-S1",
        timestamp: signedAt,
        nonce,
        signature: sig,
      }),
    ).toEqual({ valid: false, reason: "replayed_nonce" });

    // Once past both maxPastSkewMs and nonceTtlMs, pruning removes it
    now = signedAt + 60_001;
    expect(guard.pruneExpiredNonces(now)).toBe(1);
    expect(guard.getActiveNonceCount()).toBe(0);
    expect(storage.store.has("test-nonces-skew")).toBe(false);
  });

  it("persists nonces across guard instances and prunes expired persisted entries on sweep", () => {
    let now = 1_700_000_000_000;
    const storage = createMemoryStorage();
    const storageKey = "test-nonces-persist";

    const guard1 = new PasscardReplayGuard({
      secretKey: secret,
      maxPastSkewMs: 60_000,
      maxFutureSkewMs: 15_000,
      nonceTtlMs: 60_000,
      nowFn: () => now,
      storage,
      storageKey,
    });

    const nonce = "66666666666666666666666666666666";
    const sig1 = signCheckinTimestamp("seat-P1", now, nonce, secret);
    expect(
      guard1.verifyAndConsume({
        seatId: "seat-P1",
        timestamp: now,
        nonce,
        signature: sig1,
      }),
    ).toEqual({ valid: true });
    expect(storage.store.has(storageKey)).toBe(true);

    // Simulate reload with a second guard backed by the same storage
    now += 20_000;
    const guard2 = new PasscardReplayGuard({
      secretKey: secret,
      maxPastSkewMs: 60_000,
      maxFutureSkewMs: 15_000,
      nonceTtlMs: 60_000,
      nowFn: () => now,
      storage,
      storageKey,
    });

    expect(guard2.getActiveNonceCount()).toBe(1);
    expect(
      guard2.verifyAndConsume({
        seatId: "seat-P1",
        timestamp: now - 20_000,
        nonce,
        signature: sig1,
      }),
    ).toEqual({ valid: false, reason: "replayed_nonce" });

    // After expiration, a third guard prunes the stale persisted entry on init
    now += 70_000;
    const guard3 = new PasscardReplayGuard({
      secretKey: secret,
      maxPastSkewMs: 60_000,
      maxFutureSkewMs: 15_000,
      nonceTtlMs: 60_000,
      nowFn: () => now,
      storage,
      storageKey,
    });

    expect(guard3.getActiveNonceCount()).toBe(0);
    expect(storage.store.has(storageKey)).toBe(false);
  });

  it("periodically sweeps expired nonces on configured interval and stops on destroy", () => {
    jest.useFakeTimers();
    let now = 1_700_000_000_000;
    const storage = createMemoryStorage();
    const storageKey = "test-nonces-interval";

    const guard = new PasscardReplayGuard({
      secretKey: secret,
      maxPastSkewMs: 30_000,
      maxFutureSkewMs: 10_000,
      nonceTtlMs: 30_000,
      nowFn: () => now,
      storage,
      storageKey,
      pruneIntervalMs: 5_000,
    });

    const oldNonce = "77777777777777777777777777777777";
    const sigOld = signCheckinTimestamp("seat-T1", now, oldNonce, secret);
    expect(
      guard.verifyAndConsume({
        seatId: "seat-T1",
        timestamp: now,
        nonce: oldNonce,
        signature: sigOld,
      }),
    ).toEqual({ valid: true });

    // Add a fresher nonce 25s later; first nonce still active at +25s
    now += 25_000;
    const freshNonce = "88888888888888888888888888888888";
    const sigFresh = signCheckinTimestamp("seat-T1", now, freshNonce, secret);
    expect(
      guard.verifyAndConsume({
        seatId: "seat-T1",
        timestamp: now,
        nonce: freshNonce,
        signature: sigFresh,
      }),
    ).toEqual({ valid: true });
    expect(guard.getActiveNonceCount()).toBe(2);

    // Move clock to +35s from start: nonce-old expired (>30s), nonce-fresh (10s old) preserved
    now += 10_000;
    jest.advanceTimersByTime(5_000);

    expect(guard.getActiveNonceCount()).toBe(1);
    const persisted = JSON.parse(storage.store.get(storageKey) || "{}");
    expect(Object.keys(persisted)).toEqual([`seat-T1::${freshNonce}`]);

    // Destroy stops the periodic sweep timer
    guard.destroy();
    now += 60_000;
    jest.advanceTimersByTime(10_000);
    expect(guard.getActiveNonceCount()).toBe(1);
  });
});
