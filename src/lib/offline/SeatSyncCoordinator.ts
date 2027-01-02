import { LockLease, RedlockManager } from "../redis/RedlockManager";

export interface SeatHoldCommitResult {
  ok: boolean;
  reason?: "expired_or_missing" | "stale_token";
  lease?: LockLease;
}

export class SeatSyncCoordinator {
  private readonly lockManager: RedlockManager;
  private readonly committedTokenBySeat = new Map<string, number>();

  constructor(lockManager: RedlockManager = new RedlockManager()) {
    this.lockManager = lockManager;
  }

  private resourceKey(seatId: string): string {
    return `seat-hold:${seatId}`;
  }

  acquireSeatHold(
    seatId: string,
    tabId: string,
    ttlMs: number,
  ): LockLease | null {
    return this.lockManager.acquireLock(this.resourceKey(seatId), tabId, ttlMs);
  }

  extendSeatHold(
    seatId: string,
    tabId: string,
    token: number,
    ttlMs: number,
  ): boolean {
    return this.lockManager.extendLock(
      this.resourceKey(seatId),
      tabId,
      token,
      ttlMs,
    );
  }

  releaseSeatHold(seatId: string, tabId: string, token: number): boolean {
    return this.lockManager.releaseLock(this.resourceKey(seatId), tabId, token);
  }

  commitSeatHold(
    seatId: string,
    tabId: string,
    token: number,
  ): SeatHoldCommitResult {
    const resource = this.resourceKey(seatId);
    const active = this.lockManager.getActiveLease(resource);

    if (!active) {
      return { ok: false, reason: "expired_or_missing" };
    }

    const lastCommitted = this.committedTokenBySeat.get(seatId) ?? 0;
    if (
      active.ownerId !== tabId ||
      active.token !== token ||
      token < lastCommitted ||
      !this.lockManager.validateToken(resource, token)
    ) {
      return { ok: false, reason: "stale_token" };
    }

    this.committedTokenBySeat.set(seatId, token);
    return { ok: true, lease: active };
  }
}
