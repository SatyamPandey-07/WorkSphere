import { SnapshotManager } from "../snapshotManager";

describe("SnapshotManager", () => {
  it("exposes accurate snapshot and delta-log byte-size metrics", () => {
    const manager = new SnapshotManager(new Uint8Array([1, 2, 3]), {
      compactionThresholdBytes: 100,
    });

    const initial = manager.getMetrics();
    expect(initial.snapshotBytes).toBe(3);
    expect(initial.deltaLogBytes).toBe(0);
    expect(initial.totalBytes).toBe(3);
    expect(initial.deltaCount).toBe(0);
    expect(initial.needsCompaction).toBe(false);

    const res = manager.appendDelta(new Uint8Array([4, 5, 6, 7]));
    expect(res.compacted).toBe(false);
    expect(res.metrics.snapshotBytes).toBe(3);
    expect(res.metrics.deltaLogBytes).toBe(4);
    expect(res.metrics.totalBytes).toBe(7);
    expect(res.metrics.deltaCount).toBe(1);
    expect(res.metrics.needsCompaction).toBe(false);
  });

  it("automatically triggers compaction when delta logs exceed threshold and preserves state", () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let now = 1_700_000_000_000;

    // Simulate a Yjs state merger over JSON-encoded document patches
    const mergeJsonState = (updates: Uint8Array[]): Uint8Array => {
      const mergedState: Record<string, unknown> = {};
      for (const update of updates) {
        if (update.byteLength === 0) continue;
        Object.assign(mergedState, JSON.parse(decoder.decode(update)));
      }
      return encoder.encode(JSON.stringify(mergedState));
    };

    const manager = new SnapshotManager(
      encoder.encode(JSON.stringify({ title: "Doc", count: 0 })),
      {
        compactionThresholdBytes: 25,
        mergeUpdates: mergeJsonState,
        now: () => now,
      },
    );

    const first = manager.appendDelta(
      encoder.encode(JSON.stringify({ count: 1 })),
    );
    expect(first.compacted).toBe(false);
    expect(first.metrics.compactionCount).toBe(0);

    // Exceeds 25-byte delta log threshold -> triggers automatic compaction
    now += 5_000;
    const second = manager.appendDelta(
      encoder.encode(JSON.stringify({ author: "Soham", count: 2 })),
    );
    expect(second.compacted).toBe(true);
    expect(second.metrics.deltaCount).toBe(0);
    expect(second.metrics.deltaLogBytes).toBe(0);
    expect(second.metrics.compactionCount).toBe(1);
    expect(second.metrics.lastCompactedAt).toBe(now);
    expect(second.metrics.snapshotBytes).toBeGreaterThan(0);

    const compactedState = JSON.parse(decoder.decode(manager.getSnapshot()));
    expect(compactedState).toEqual({
      title: "Doc",
      count: 2,
      author: "Soham",
    });
  });

  it("is a no-op when compact() is called with an empty delta log", () => {
    const manager = new SnapshotManager(new Uint8Array([9, 8, 7]), {
      compactionThresholdBytes: 10,
    });

    const metrics = manager.compact();
    expect(metrics.compactionCount).toBe(0);
    expect(metrics.lastCompactedAt).toBeNull();
    expect(Array.from(manager.getSnapshot())).toEqual([9, 8, 7]);
  });
});
