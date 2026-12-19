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

export * from "./qrPasscardReplayGuard";
