export interface SnapshotMetrics {
  snapshotBytes: number;
  deltaLogBytes: number;
  totalBytes: number;
  deltaCount: number;
  thresholdBytes: number;
  compactionCount: number;
  needsCompaction: boolean;
  lastCompactedAt: number | null;
}

export interface SnapshotManagerOptions {
  /** Total delta-log byte threshold that triggers automatic compaction. */
  compactionThresholdBytes?: number;
  /** Optional delta count threshold that also triggers compaction. */
  maxDeltaCount?: number;
  /**
   * Merges the current snapshot and accumulated delta updates into a single
   * compacted snapshot update. Wire to Yjs (`Y.mergeUpdates`) in production.
   */
  mergeUpdates?: (updates: Uint8Array[]) => Uint8Array;
  /** Injectable clock for deterministic unit testing. */
  now?: () => number;
}

export interface AppendDeltaResult {
  compacted: boolean;
  metrics: SnapshotMetrics;
}

/**
 * Default binary merger that preserves all delta payloads inside a single
 * length-prefixed frame when no external Yjs merger is injected.
 */
function defaultMergeUpdates(updates: Uint8Array[]): Uint8Array {
  const totalPayload = updates.reduce((sum, u) => sum + 4 + u.byteLength, 0);
  const merged = new Uint8Array(totalPayload);
  const view = new DataView(merged.buffer);
  let offset = 0;

  for (const update of updates) {
    view.setUint32(offset, update.byteLength, false);
    offset += 4;
    merged.set(update, offset);
    offset += update.byteLength;
  }

  return merged;
}

/**
 * Manages CRDT/Yjs snapshots and append-only delta logs, exposing byte-size
 * metrics and automatically compacting when delta logs exceed configured limits.
 */
export class SnapshotManager {
  private snapshot: Uint8Array;
  private deltas: Uint8Array[] = [];
  private compactionCount = 0;
  private lastCompactedAt: number | null = null;

  private readonly compactionThresholdBytes: number;
  private readonly maxDeltaCount: number | null;
  private readonly mergeUpdates: (updates: Uint8Array[]) => Uint8Array;
  private readonly now: () => number;

  constructor(
    initialSnapshot: Uint8Array = new Uint8Array(0),
    options: SnapshotManagerOptions = {},
  ) {
    this.snapshot = new Uint8Array(initialSnapshot);
    this.compactionThresholdBytes =
      options.compactionThresholdBytes ?? 64 * 1024;
    this.maxDeltaCount = options.maxDeltaCount ?? null;
    this.mergeUpdates = options.mergeUpdates ?? defaultMergeUpdates;
    this.now = options.now ?? (() => Date.now());
  }

  getSnapshot(): Uint8Array {
    return new Uint8Array(this.snapshot);
  }

  getDeltas(): Uint8Array[] {
    return this.deltas.map((d) => new Uint8Array(d));
  }

  getMetrics(): SnapshotMetrics {
    const snapshotBytes = this.snapshot.byteLength;
    const deltaLogBytes = this.deltas.reduce((sum, d) => sum + d.byteLength, 0);
    const deltaCount = this.deltas.length;
    const needsCompaction =
      deltaLogBytes > this.compactionThresholdBytes ||
      (this.maxDeltaCount !== null && deltaCount > this.maxDeltaCount);

    return {
      snapshotBytes,
      deltaLogBytes,
      totalBytes: snapshotBytes + deltaLogBytes,
      deltaCount,
      thresholdBytes: this.compactionThresholdBytes,
      compactionCount: this.compactionCount,
      needsCompaction,
      lastCompactedAt: this.lastCompactedAt,
    };
  }

  /**
   * Appends a Yjs delta update and automatically triggers compaction if the
   * delta log exceeds the configured byte or count threshold.
   */
  appendDelta(delta: Uint8Array): AppendDeltaResult {
    this.deltas.push(new Uint8Array(delta));
    let compacted = false;

    if (this.getMetrics().needsCompaction) {
      this.compact();
      compacted = true;
    }

    return {
      compacted,
      metrics: this.getMetrics(),
    };
  }

  /**
   * Compacts the current snapshot and all buffered delta updates into a new
   * snapshot, clearing the delta log while preserving document state.
   */
  compact(): SnapshotMetrics {
    if (this.deltas.length === 0) {
      return this.getMetrics();
    }

    const inputs =
      this.snapshot.byteLength > 0
        ? [this.snapshot, ...this.deltas]
        : [...this.deltas];
    this.snapshot = this.mergeUpdates(inputs);
    this.deltas = [];
    this.compactionCount += 1;
    this.lastCompactedAt = this.now();

    return this.getMetrics();
  }
}
