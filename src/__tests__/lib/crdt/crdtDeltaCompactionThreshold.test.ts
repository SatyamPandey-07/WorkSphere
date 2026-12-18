import * as Y from "yjs";
import { compactDeltaUpdatesWithThreshold } from "@/lib/crdt/snapshotManager";
import {
  CompactingCrdtJournal,
  OfflineCanvasProvider,
} from "@/lib/crdt/canvasProvider";

describe("CRDT Delta Compaction & Bounded History", () => {
  it("preserves 100% of active canvas shapes/metadata and reduces payload size past threshold", () => {
    const sourceDoc = new Y.Doc();
    const shapes = sourceDoc.getMap<Record<string, unknown>>("shapes");
    const deltas: Uint8Array[] = [];

    sourceDoc.on("update", (update: Uint8Array) => {
      deltas.push(update);
    });

    // Simulate 40 incremental edits overwriting the same shape coordinates + adding final shapes
    for (let i = 0; i < 35; i++) {
      shapes.set("rect-1", { id: "rect-1", x: i * 10, y: i * 5, label: `Step ${i}` });
    }
    shapes.set("circle-2", { id: "circle-2", x: 300, y: 400, color: "#2563eb" });

    const result = compactDeltaUpdatesWithThreshold(deltas, {
      maxDeltaCount: 10,
      maxUndoHistory: 5,
    });

    expect(result.compacted).toBe(true);
    expect(result.afterBytes).toBeLessThan(result.beforeBytes);
    expect(result.retainedHistory).toHaveLength(5);

    // Apply compacted snapshot to a fresh peer Y.Doc and verify identical state
    const peerDoc = new Y.Doc();
    Y.applyUpdate(peerDoc, result.mergedUpdate);
    const peerShapes = peerDoc.getMap<Record<string, unknown>>("shapes");

    expect(peerShapes.get("rect-1")).toEqual({
      id: "rect-1",
      x: 340,
      y: 170,
      label: "Step 34",
    });
    expect(peerShapes.get("circle-2")).toEqual({
      id: "circle-2",
      x: 300,
      y: 400,
      color: "#2563eb",
    });
  });

  it("does not flag compaction when deltas remain below thresholds", () => {
    const doc = new Y.Doc();
    const deltas: Uint8Array[] = [];
    doc.on("update", (u: Uint8Array) => deltas.push(u));
    doc.getArray("items").insert(0, ["a", "b"]);

    const result = compactDeltaUpdatesWithThreshold(deltas, {
      maxDeltaCount: 25,
      maxTotalBytes: 64 * 1024,
    });

    expect(result.compacted).toBe(false);
    expect(result.retainedHistory).toHaveLength(1);
  });

  it("preserves active local cursor metadata when the history window is trimmed", () => {
    const doc = new Y.Doc();
    const deltas: Uint8Array[] = [];
    doc.on("update", (update: Uint8Array) => deltas.push(update));

    const cursors = doc.getMap<{ x: number; y: number }>("cursors");
    const shapes = doc.getMap<number>("shapes");
    cursors.set("local", { x: 12, y: 24 });
    for (let i = 0; i < 8; i++) {
      shapes.set("rect", i);
    }

    const result = compactDeltaUpdatesWithThreshold(deltas, {
      maxDeltaCount: 3,
      maxUndoHistory: 3,
    });
    expect(result.compacted).toBe(true);
    expect(result.retainedHistory).toHaveLength(3);

    const restored = new Y.Doc();
    for (const update of result.retainedHistory) Y.applyUpdate(restored, update);
    expect(restored.getMap("cursors").get("local")).toEqual({ x: 12, y: 24 });
    expect(restored.getMap("shapes").get("rect")).toBe(7);
    restored.destroy();
    doc.destroy();
  });

  it("exposes { compactedCount, lastCompactedBytes, undoDepth } telemetry stats from canvasProvider", async () => {
    const doc = new Y.Doc();
    const shapes = doc.getMap<Record<string, unknown>>("shapes");
    const undoManager = new Y.UndoManager(shapes);

    const provider = new OfflineCanvasProvider({
      roomId: "room-telemetry-stats",
      doc,
      entryThreshold: 5,
      byteThreshold: 64 * 1024,
      undoManager,
    });
    provider.setOnlineStatus(false);

    expect(provider.getCompactionStats()).toEqual({
      compactedCount: 0,
      lastCompactedBytes: 0,
      undoDepth: 0,
    });

    for (let i = 0; i < 6; i++) {
      doc.transact(() => {
        shapes.set(`shape-${i}`, { id: `shape-${i}`, x: i * 10, y: i * 10 });
      });
    }

    // Wait for queued async appendUpdate/compaction calls triggered by doc.on('update')
    await provider.flushPendingWrites();

    const statsAfterThreshold = provider.getCompactionStats();
    expect(statsAfterThreshold.compactedCount).toBe(1);
    expect(statsAfterThreshold.lastCompactedBytes).toBeGreaterThan(0);
    expect(statsAfterThreshold.undoDepth).toBe(undoManager.undoStack.length);
    expect(statsAfterThreshold.undoDepth).toBeGreaterThan(0);

    provider.destroy();
  });

  it("tracks journal depth as undoDepth fallback when no UndoManager is attached", async () => {
    const doc = new Y.Doc();
    const yText = doc.getText("notes");
    const journal = new CompactingCrdtJournal({
      roomId: "room-telemetry-fallback",
      doc,
      entryThreshold: 3,
    });

    for (let i = 0; i < 3; i++) {
      const prev = Y.encodeStateVector(doc);
      yText.insert(yText.length, `x${i}`);
      await journal.appendUpdate(Y.encodeStateAsUpdate(doc, prev));
    }

    expect(journal.getCompactionStats()).toEqual({
      compactedCount: 0,
      lastCompactedBytes: 0,
      undoDepth: 3,
    });

    const prev = Y.encodeStateVector(doc);
    yText.insert(yText.length, "x3");
    const appendResult = await journal.appendUpdate(Y.encodeStateAsUpdate(doc, prev));
    expect(appendResult.compacted).toBe(true);

    const statsAfter = journal.getCompactionStats();
    expect(statsAfter.compactedCount).toBe(1);
    expect(statsAfter.lastCompactedBytes).toBe(appendResult.totalBytes);
    expect(statsAfter.undoDepth).toBe(1);

    await journal.clear();
    expect(journal.getCompactionStats()).toEqual({
      compactedCount: 1,
      lastCompactedBytes: appendResult.totalBytes,
      undoDepth: 0,
    });
  });
});
