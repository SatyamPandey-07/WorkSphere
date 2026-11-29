import {
    OfflineSyncQueue,
    formatHlcTimestamp,
    sortPendingMutationsForReplay,
    OfflineQueuedMutation,
} from '@/lib/offline/syncQueue';

describe('OfflineSyncQueue (Monotonic Sequence + HLC Replay Ordering)', () => {
    test('sorts out-of-order pending mutations by monotonic sequence first, then HLC timestamp before replaying', async () => {
        const queue = new OfflineSyncQueue<{ status?: string; text?: string }>({
            nodeId: 'tab-pune-01',
        });

        // Hydrate mutations in scrambled IndexedDB cursor order
        queue.enqueue({
            id: 'mut-4',
            sequence: 3,
            hlcTimestamp: formatHlcTimestamp({
                wallTimeMs: 1_700_000_005_000,
                logical: 0,
                nodeId: 'tab-pune-01',
            }),
            entityType: 'booking',
            entityId: 'bk-101',
            operation: 'DELETE',
            payload: { status: 'CANCELLED' },
        });

        queue.enqueue({
            id: 'mut-2',
            sequence: 2,
            hlcTimestamp: formatHlcTimestamp({
                wallTimeMs: 1_700_000_002_000,
                logical: 1,
                nodeId: 'tab-pune-01',
            }),
            entityType: 'booking',
            entityId: 'bk-101',
            operation: 'UPDATE',
            payload: { status: 'EXTENDED' },
        });

        // Same sequence (2) as mut-2, but earlier HLC logical tick (logical: 0 < logical: 1)
        queue.enqueue({
            id: 'mut-1',
            sequence: 2,
            hlcTimestamp: formatHlcTimestamp({
                wallTimeMs: 1_700_000_002_000,
                logical: 0,
                nodeId: 'tab-pune-01',
            }),
            entityType: 'booking',
            entityId: 'bk-101',
            operation: 'UPDATE',
            payload: { status: 'CHECKED_IN' },
        });

        // Sequence 1 even if device wall clock drifted slightly ahead
        queue.enqueue({
            id: 'mut-0',
            sequence: 1,
            hlcTimestamp: formatHlcTimestamp({
                wallTimeMs: 1_700_000_010_000,
                logical: 0,
                nodeId: 'tab-pune-01',
            }),
            entityType: 'booking',
            entityId: 'bk-101',
            operation: 'CREATE',
            payload: { status: 'CREATED' },
        });

        const executionOrder: string[] = [];

        const result = await queue.replayAll(async (mutation) => {
            executionOrder.push(mutation.id);
        });

        expect(executionOrder).toEqual(['mut-0', 'mut-1', 'mut-2', 'mut-4']);
        expect(result.replayedIds).toEqual(['mut-0', 'mut-1', 'mut-2', 'mut-4']);
        expect(result.failedIds).toEqual([]);
        expect(queue.size).toBe(0);
    });

    test('sortPendingMutationsForReplay preserves input array immutability and orders same-millisecond HLC ticks', () => {
        const unsorted: OfflineQueuedMutation[] = [
            {
                id: 'c',
                sequence: 10,
                hlcTimestamp: formatHlcTimestamp({
                    wallTimeMs: 5000,
                    logical: 2,
                    nodeId: 'node-a',
                }),
                entityType: 'note',
                entityId: 'note-1',
                operation: 'UPDATE',
                payload: {},
                retryCount: 0,
                createdAtMs: 5000,
            },
            {
                id: 'a',
                sequence: 10,
                hlcTimestamp: formatHlcTimestamp({
                    wallTimeMs: 5000,
                    logical: 0,
                    nodeId: 'node-a',
                }),
                entityType: 'note',
                entityId: 'note-1',
                operation: 'UPDATE',
                payload: {},
                retryCount: 0,
                createdAtMs: 5000,
            },
            {
                id: 'b',
                sequence: 10,
                hlcTimestamp: formatHlcTimestamp({
                    wallTimeMs: 5000,
                    logical: 1,
                    nodeId: 'node-a',
                }),
                entityType: 'note',
                entityId: 'note-1',
                operation: 'UPDATE',
                payload: {},
                retryCount: 0,
                createdAtMs: 5000,
            },
        ];

        const sorted = sortPendingMutationsForReplay(unsorted);

        expect(sorted.map((m) => m.id)).toEqual(['a', 'b', 'c']);
        // Original input slice remains untouched
        expect(unsorted.map((m) => m.id)).toEqual(['c', 'a', 'b']);
    });
});