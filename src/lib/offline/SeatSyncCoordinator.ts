import { withWebLock } from "@/lib/webLock";
import { LockLease, RedlockManager } from "../redis/RedlockManager";

export interface SeatVersionTag {
  epoch: number;
  sequenceId: number;
  updatedAt: number;
}

export interface InFlightReconciliation {
  venueId: string;
  seatId?: string;
  startedAt: number;
  baselineEpoch: number;
  baselineSequenceId: number;
}

export interface SeatHoldCommitResult {
  ok: boolean;
  reason?: "expired_or_missing" | "stale_token";
  lease?: LockLease;
}

export class SeatSyncCoordinator {
  private static instance: SeatSyncCoordinator | null = null;

  private readonly lockManager: RedlockManager;
  private readonly committedTokenBySeat = new Map<string, number>();

  // Track latest accepted authoritative server version tag per key (venueId or `${venueId}:${seatId}`)
  private serverVersions = new Map<string, SeatVersionTag>();

  // Track active in-flight reconciliations (e.g. HTTP POST in progress)
  private inFlightReconciliations = new Map<string, InFlightReconciliation>();

  // Track the timestamp of the most recent completed reconciliation
  private lastReconciliationTimestamps = new Map<string, number>();

  // In-memory per-key lock queue for environments where Web Locks are unavailable or as serialization helper
  private mutexChains = new Map<string, Promise<unknown>>();

  constructor(lockManager: RedlockManager = new RedlockManager()) {
    this.lockManager = lockManager;
  }

  public static getInstance(): SeatSyncCoordinator {
    if (!SeatSyncCoordinator.instance) {
      SeatSyncCoordinator.instance = new SeatSyncCoordinator();
    }
    return SeatSyncCoordinator.instance;
  }

  public static resetInstance(): void {
    if (SeatSyncCoordinator.instance) {
      SeatSyncCoordinator.instance.serverVersions.clear();
      SeatSyncCoordinator.instance.inFlightReconciliations.clear();
      SeatSyncCoordinator.instance.lastReconciliationTimestamps.clear();
      SeatSyncCoordinator.instance.mutexChains.clear();
      SeatSyncCoordinator.instance.committedTokenBySeat.clear();
      SeatSyncCoordinator.instance = null;
    }
  }

  public getKey(venueId: string, seatId?: string): string {
    return seatId ? `${venueId}:${seatId}` : venueId;
  }

  public getLockName(venueId: string, seatId?: string): string {
    return `worksphere-seat-sync:${this.getKey(venueId, seatId)}`;
  }

  public async runWithSeatLock<T>(
    venueId: string,
    seatId: string | undefined,
    operation: () => Promise<T>,
    timeoutMs: number = 5000,
  ): Promise<T> {
    const key = this.getKey(venueId, seatId);
    const lockName = this.getLockName(venueId, seatId);

    const executeInMutex = async (): Promise<T> => {
      const currentChain = this.mutexChains.get(key) || Promise.resolve();
      let releaseMutex: () => void;
      const nextChain = new Promise<void>((resolve) => {
        releaseMutex = resolve;
      });

      this.mutexChains.set(
        key,
        currentChain.then(() => nextChain).catch(() => nextChain),
      );

      await currentChain;
      try {
        return await operation();
      } finally {
        releaseMutex!();
        if (this.mutexChains.get(key) === nextChain) {
          this.mutexChains.delete(key);
        }
      }
    };

    return withWebLock(() => executeInMutex(), lockName, {
      timeoutMs,
      fallbackOnTimeout: true,
    });
  }

  public markReconciliationStart(venueId: string, seatId?: string): void {
    const key = this.getKey(venueId, seatId);
    const baseline =
      this.serverVersions.get(key) ||
      (seatId ? this.serverVersions.get(venueId) : undefined);
    this.inFlightReconciliations.set(key, {
      venueId,
      seatId,
      startedAt: Date.now(),
      baselineEpoch: baseline?.epoch ?? 0,
      baselineSequenceId: baseline?.sequenceId ?? 0,
    });
  }

  public markReconciliationEnd(venueId: string, seatId?: string): void {
    const key = this.getKey(venueId, seatId);
    this.inFlightReconciliations.delete(key);
    this.lastReconciliationTimestamps.set(key, Date.now());
  }

  public isReconciliationInFlight(venueId: string, seatId?: string): boolean {
    const key = this.getKey(venueId, seatId);
    if (this.inFlightReconciliations.has(key)) return true;
    if (seatId && this.inFlightReconciliations.has(venueId)) return true;
    return false;
  }

  public recordServerVersion(
    venueId: string,
    seatId: string | undefined,
    epoch: number = 0,
    sequenceId: number = 0,
  ): void {
    const key = this.getKey(venueId, seatId);
    this.serverVersions.set(key, {
      epoch,
      sequenceId,
      updatedAt: Date.now(),
    });
  }

  public shouldAcceptUpdate(
    venueId: string,
    seatId: string | undefined,
    frameEpoch: number = 0,
    frameSequenceId: number = 0,
  ): boolean {
    const key = this.getKey(venueId, seatId);
    const inFlight =
      this.inFlightReconciliations.get(key) ||
      (seatId ? this.inFlightReconciliations.get(venueId) : undefined);

    if (inFlight) {
      if (frameEpoch < inFlight.baselineEpoch) {
        return false;
      }
      if (
        frameEpoch === inFlight.baselineEpoch &&
        frameSequenceId <= inFlight.baselineSequenceId
      ) {
        return false;
      }
      if (frameEpoch === 0 && frameSequenceId === 0) {
        return false;
      }
    }

    const current =
      this.serverVersions.get(key) ||
      (seatId ? this.serverVersions.get(venueId) : undefined);

    if (!current) {
      return true;
    }

    if (frameEpoch < current.epoch) {
      return false;
    }

    if (frameEpoch === current.epoch && frameSequenceId <= current.sequenceId) {
      return false;
    }

    return true;
  }

  public acceptUpdate(
    venueId: string,
    seatId: string | undefined,
    frameEpoch: number = 0,
    frameSequenceId: number = 0,
  ): boolean {
    if (
      !this.shouldAcceptUpdate(venueId, seatId, frameEpoch, frameSequenceId)
    ) {
      return false;
    }

    this.recordServerVersion(venueId, seatId, frameEpoch, frameSequenceId);
    return true;
  }

  public getVersion(
    venueId: string,
    seatId?: string,
  ): SeatVersionTag | undefined {
    return this.serverVersions.get(this.getKey(venueId, seatId));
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

export const seatSyncCoordinator = SeatSyncCoordinator.getInstance();
