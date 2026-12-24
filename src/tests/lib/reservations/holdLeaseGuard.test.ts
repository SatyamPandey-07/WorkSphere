import { describe, expect, it } from "vitest";
import {
  HOLD_LEASE_DURATION_MS,
  isHoldLeaseActive,
  verifyAndLockHoldForPayment,
  type SeatHoldRecord,
} from "../../../lib/reservations/holdLeaseGuard";

function createInMemoryHoldStore(initial: SeatHoldRecord) {
  let state: SeatHoldRecord = { ...initial };
  let lock = Promise.resolve();

  const runInTransaction: Parameters<
    typeof verifyAndLockHoldForPayment
  >[0]["runInTransaction"] = async (fn) => {
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    const prev = lock;
    lock = prev.then(() => next);
    await prev;
    try {
      return await fn({
        findHoldById: async (id) => (state.holdId === id ? { ...state } : null),
        compareAndSwapHold: async (id, expectedVersion, patch) => {
          if (state.holdId !== id || state.version !== expectedVersion) {
            return null;
          }
          state = { ...state, ...patch };
          return { ...state };
        },
      });
    } finally {
      release();
    }
  };

  const expireNow = async () => {
    await runInTransaction(async (tx) => {
      const hold = await tx.findHoldById(state.holdId);
      if (hold && hold.status === "HELD") {
        await tx.compareAndSwapHold(hold.holdId, hold.version, {
          status: "EXPIRED",
          expiresAtMs: hold.expiresAtMs,
          version: hold.version + 1,
        });
      }
      return {
        ok: false,
        status: 410,
        code: "HOLD_LEASE_EXPIRED",
        error: "expired",
      };
    });
  };

  return { runInTransaction, expireNow, getState: () => ({ ...state }) };
}

describe("Seat Hold Lease Guard (#9733)", () => {
  const t0 = 1_700_000_000_000;
  const baseHold: SeatHoldRecord = {
    holdId: "hold-1",
    deskId: "desk-42",
    userId: "user-1",
    status: "HELD",
    createdAtMs: t0,
    expiresAtMs: t0 + HOLD_LEASE_DURATION_MS,
    version: 1,
  };

  it("rejects payment intent with 410 Gone at T=15m01s", async () => {
    const store = createInMemoryHoldStore(baseHold);
    const result = await verifyAndLockHoldForPayment({
      holdId: "hold-1",
      userId: "user-1",
      nowMs: t0 + HOLD_LEASE_DURATION_MS + 1000,
      runInTransaction: store.runInTransaction,
    });

    expect(
      isHoldLeaseActive(baseHold, t0 + HOLD_LEASE_DURATION_MS + 1000),
    ).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(410);
    expect(store.getState().status).toBe("HELD");
  });

  it("atomically locks active hold for payment before expiry", async () => {
    const store = createInMemoryHoldStore(baseHold);
    const result = await verifyAndLockHoldForPayment({
      holdId: "hold-1",
      userId: "user-1",
      nowMs: t0 + HOLD_LEASE_DURATION_MS - 5000,
      runInTransaction: store.runInTransaction,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(store.getState().status).toBe("CHECKOUT_LOCKED");
    expect(store.getState().version).toBe(2);
  });

  it("prevents orphan payment intent when cleaner races with checkout", async () => {
    const store = createInMemoryHoldStore(baseHold);

    const [, checkoutResult] = await Promise.all([
      store.expireNow(),
      verifyAndLockHoldForPayment({
        holdId: "hold-1",
        userId: "user-1",
        nowMs: t0 + HOLD_LEASE_DURATION_MS - 100,
        runInTransaction: store.runInTransaction,
      }),
    ]);

    expect(store.getState().status).toBe("EXPIRED");
    expect(checkoutResult.ok).toBe(false);
    expect(checkoutResult.status).toBe(410);
  });
});
