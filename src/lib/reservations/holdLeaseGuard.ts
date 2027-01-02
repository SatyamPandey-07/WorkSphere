export const HOLD_LEASE_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export type SeatHoldStatus =
  "HELD" | "CHECKOUT_LOCKED" | "BOOKED" | "EXPIRED" | "RELEASED";

export interface SeatHoldRecord {
  holdId: string;
  deskId: string;
  userId: string;
  status: SeatHoldStatus;
  createdAtMs: number;
  expiresAtMs: number;
  version: number;
}

export type VerifyLeaseResult =
  | {
      ok: true;
      status: 200;
      hold: SeatHoldRecord;
    }
  | {
      ok: false;
      status: 404 | 409 | 410;
      error: string;
      code: "HOLD_NOT_FOUND" | "HOLD_CONFLICT" | "HOLD_LEASE_EXPIRED";
    };

/**
 * Checks whether a seat hold lease is strictly valid at `nowMs`.
 * Returns `false` at or after `expiresAtMs` (closing the T=15m00s / T=15m01s race window).
 */
export function isHoldLeaseActive(
  hold: Pick<SeatHoldRecord, "status" | "expiresAtMs">,
  nowMs: number = Date.now(),
): boolean {
  return hold.status === "HELD" && nowMs < hold.expiresAtMs;
}

/**
 * Atomically verifies and transitions a seat hold from `HELD` -> `CHECKOUT_LOCKED`
 * before dispatching a payment gateway intent.
 *
 * Returns HTTP `410 Gone` if the 15-minute lease has expired so no orphan deposit
 * or payment intent can be created for a desk that has been (or is being) released.
 */
export async function verifyAndLockHoldForPayment(params: {
  holdId: string;
  userId: string;
  nowMs?: number;
  /** Runs the read + conditional compare-and-swap update inside a single DB transaction */
  runInTransaction: (
    fn: (tx: {
      findHoldById: (id: string) => Promise<SeatHoldRecord | null>;
      compareAndSwapHold: (
        id: string,
        expectedVersion: number,
        next: { status: SeatHoldStatus; expiresAtMs: number; version: number },
      ) => Promise<SeatHoldRecord | null>;
    }) => Promise<VerifyLeaseResult>,
  ) => Promise<VerifyLeaseResult>;
  /** Optional renewal window granted while payment gateway intent is in flight (default: 2 min) */
  checkoutGraceMs?: number;
}): Promise<VerifyLeaseResult> {
  const {
    holdId,
    userId,
    nowMs = Date.now(),
    runInTransaction,
    checkoutGraceMs = 2 * 60 * 1000,
  } = params;

  return runInTransaction(async (tx) => {
    const hold = await tx.findHoldById(holdId);
    if (!hold) {
      return {
        ok: false,
        status: 404,
        code: "HOLD_NOT_FOUND",
        error: "Seat hold not found.",
      };
    }

    if (hold.userId !== userId) {
      return {
        ok: false,
        status: 409,
        code: "HOLD_CONFLICT",
        error: "Seat hold belongs to another user.",
      };
    }

    if (hold.status !== "HELD" || nowMs >= hold.expiresAtMs) {
      return {
        ok: false,
        status: 410,
        code: "HOLD_LEASE_EXPIRED",
        error:
          "Seat hold lease has expired. Please select a desk again before paying.",
      };
    }

    const updated = await tx.compareAndSwapHold(hold.holdId, hold.version, {
      status: "CHECKOUT_LOCKED",
      expiresAtMs: Math.max(hold.expiresAtMs, nowMs + checkoutGraceMs),
      version: hold.version + 1,
    });

    if (!updated) {
      return {
        ok: false,
        status: 410,
        code: "HOLD_LEASE_EXPIRED",
        error:
          "Seat hold was modified or expired concurrently. Payment intent aborted.",
      };
    }

    return {
      ok: true,
      status: 200,
      hold: updated,
    };
  });
}
