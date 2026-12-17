import {
  SEAT_LOCK_EXTEND_LUA,
  SeatLockData,
  acquireSeatWebLock,
  extendSeatHold,
  getLockKey,
  resetMemorySeatLocks,
} from "@/lib/locks/seatHoldLock";

jest.mock("@/lib/redis", () => ({
  getRedis: jest.fn(() => null),
}));

import { getRedis } from "@/lib/redis";

const mockedGetRedis = getRedis as jest.MockedFunction<typeof getRedis>;

/**
 * Simulates Redis single-threaded atomic Lua execution for SEAT_LOCK_EXTEND_LUA
 * while allowing async microtask interleaving around the Redis round-trip.
 */
function createAtomicMockRedis(initialKey: string, initialLock: SeatLockData) {
  const store = new Map<string, string>([
    [initialKey, JSON.stringify(initialLock)],
  ]);
  const ttls = new Map<string, number>();

  const evalFn = jest.fn(
    async (_script: string, keys: string[], args: string[]) => {
      // Simulate network latency before Redis executes the script atomically
      await Promise.resolve();

      const key = keys[0];
      const [userId, providedToken, nowStr, extSecStr, minRemStr] = args;
      const currentRaw = store.get(key);
      if (!currentRaw) return ["NOT_FOUND"];

      const decoded = JSON.parse(currentRaw) as SeatLockData;
      const nowMs = Number(nowStr);
      if (nowMs >= decoded.expiresAt) {
        store.delete(key);
        return ["NOT_FOUND"];
      }

      if (decoded.userId !== userId) {
        return ["UNAUTHORIZED"];
      }

      if (!decoded.fencingToken || decoded.fencingToken !== providedToken) {
        return ["UNAUTHORIZED"];
      }

      if (decoded.extensionUsed === true) {
        return ["ALREADY_EXTENDED"];
      }

      const remainingSec = Math.ceil((decoded.expiresAt - nowMs) / 1000);
      if (remainingSec <= Number(minRemStr)) {
        return ["TOO_CLOSE_TO_EXPIRY", String(remainingSec)];
      }

      const newExpiresAt = decoded.expiresAt + Number(extSecStr) * 1000;
      const newTtlSec = Math.max(1, Math.ceil((newExpiresAt - nowMs) / 1000));
      const updated: SeatLockData = {
        ...decoded,
        expiresAt: newExpiresAt,
        extensionUsed: true,
        version: (decoded.version || 1) + 1,
      };

      store.set(key, JSON.stringify(updated));
      ttls.set(key, newTtlSec);
      return ["OK", JSON.stringify(updated), String(newTtlSec)];
    },
  );

  return {
    eval: evalFn,
    getStoredLock: (key: string) => {
      const raw = store.get(key);
      return raw ? (JSON.parse(raw) as SeatLockData) : null;
    },
    getTtl: (key: string) => ttls.get(key),
  };
}

describe("Atomic fence token comparison in extendSeatHold (#10642)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-11-30T10:00:00.000Z"));
    resetMemorySeatLocks();
    mockedGetRedis.mockReturnValue(null);
  });

  afterEach(() => {
    resetMemorySeatLocks();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it("allows only one concurrent extendSeatHold call to succeed and atomically updates TTL", async () => {
    const acquired = await acquireSeatWebLock(
      "venue-race",
      "seat-7",
      "user-1",
      "Gaurika",
      300,
    );
    expect(acquired.success).toBe(true);
    const originalLock = acquired.lock!;
    const token = originalLock.fencingToken!;
    const key = getLockKey("venue-race", "seat-7");

    const mockRedis = createAtomicMockRedis(key, originalLock);
    mockedGetRedis.mockReturnValue(mockRedis as never);

    // Fire 5 concurrent extendSeatHold calls with the exact same valid token
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        extendSeatHold("venue-race", "seat-7", "user-1", token),
      ),
    );

    expect(mockRedis.eval).toHaveBeenCalledTimes(5);
    expect(mockRedis.eval).toHaveBeenCalledWith(
      SEAT_LOCK_EXTEND_LUA,
      [key],
      expect.any(Array),
    );

    const successes = results.filter((r) => r.success);
    const alreadyExtendedRejections = results.filter(
      (r) => !r.success && r.reason === "ALREADY_EXTENDED",
    );

    // Strictly one caller wins; all racing duplicates are atomically rejected
    expect(successes).toHaveLength(1);
    expect(alreadyExtendedRejections).toHaveLength(4);

    const storedAfter = mockRedis.getStoredLock(key)!;
    expect(storedAfter.expiresAt).toBe(originalLock.expiresAt + 300_000);
    expect(storedAfter.extensionUsed).toBe(true);
    expect(storedAfter.version).toBe(originalLock.version + 1);
    expect(mockRedis.getTtl(key)).toBe(600);
  });

  it("rejects concurrent stale-token extension when a newer lock supersedes the fence token", async () => {
    const first = await acquireSeatWebLock(
      "venue-race",
      "seat-8",
      "user-1",
      "Gaurika",
      300,
    );
    const staleToken = first.lock!.fencingToken!;

    // Re-acquire advances the monotonic fence token
    const second = await acquireSeatWebLock(
      "venue-race",
      "seat-8",
      "user-1",
      "Gaurika",
      300,
    );
    const currentLock = second.lock!;
    const validToken = currentLock.fencingToken!;
    const key = getLockKey("venue-race", "seat-8");

    const mockRedis = createAtomicMockRedis(key, currentLock);
    mockedGetRedis.mockReturnValue(mockRedis as never);

    const [staleAttempt, validAttempt] = await Promise.all([
      extendSeatHold("venue-race", "seat-8", "user-1", staleToken),
      extendSeatHold("venue-race", "seat-8", "user-1", validToken),
    ]);

    expect(staleAttempt).toEqual({
      success: false,
      reason: "UNAUTHORIZED",
    });
    expect(validAttempt.success).toBe(true);
    expect(validAttempt.lock?.expiresAt).toBe(currentLock.expiresAt + 300_000);
  });
});