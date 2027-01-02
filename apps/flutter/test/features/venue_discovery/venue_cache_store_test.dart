import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/data/venue_cache_store.dart';

void main() {
  test('returns cached venues when offline without calling remote fetcher',
      () async {
    var now = DateTime(2027, 1, 1, 10, 0);
    final db = InMemoryVenueCacheDatabase();
    await db.replaceAll([
      CachedVenueSummary(id: 'v1', name: 'Offline Hub', cachedAt: now),
    ]);

    var remoteCalls = 0;
    final repo = VenueSummaryCacheRepository(
      database: db,
      isOnline: () async => false,
      fetchRemote: () async {
        remoteCalls++;
        return const [];
      },
      ttl: const Duration(minutes: 10),
      nowProvider: () => now,
    );

    final result = await repo.loadVenues();
    expect(result.fromCache, isTrue);
    expect(result.backgroundRefreshScheduled, isFalse);
    expect(result.venues.single.name, 'Offline Hub');
    expect(remoteCalls, 0);
  });

  test('returns stale cache immediately and refreshes in background when online',
      () async {
    var now = DateTime(2027, 1, 1, 10, 0);
    final db = InMemoryVenueCacheDatabase();
    await db.replaceAll([
      CachedVenueSummary(
        id: 'v1',
        name: 'Old Venue',
        cachedAt: now.subtract(const Duration(minutes: 30)),
      ),
    ]);

    final repo = VenueSummaryCacheRepository(
      database: db,
      isOnline: () async => true,
      fetchRemote: () async => [
        CachedVenueSummary(id: 'v2', name: 'Fresh Venue', cachedAt: now),
      ],
      ttl: const Duration(minutes: 15),
      nowProvider: () => now,
    );

    final initial = await repo.loadVenues();
    expect(initial.fromCache, isTrue);
    expect(initial.isStale, isTrue);
    expect(initial.backgroundRefreshScheduled, isTrue);
    expect(initial.venues.single.name, 'Old Venue');

    await repo.pendingRefresh;
    final updatedRows = await db.readAll();
    expect(updatedRows.single.name, 'Fresh Venue');
  });

  test('keeps existing cache if background refresh throws', () async {
    final now = DateTime(2027, 1, 1, 10, 0);
    final db = InMemoryVenueCacheDatabase();
    await db.replaceAll([
      CachedVenueSummary(
        id: 'v1',
        name: 'Resilient Venue',
        cachedAt: now.subtract(const Duration(hours: 1)),
      ),
    ]);

    final repo = VenueSummaryCacheRepository(
      database: db,
      isOnline: () async => true,
      fetchRemote: () async => throw Exception('network timeout'),
      ttl: const Duration(minutes: 10),
      nowProvider: () => now,
    );

    await repo.loadVenues();
    await repo.pendingRefresh;

    final rows = await db.readAll();
    expect(rows.single.name, 'Resilient Venue');
  });

  test('fetches synchronously and populates cache when empty and online',
      () async {
    final now = DateTime(2027, 1, 1, 10, 0);
    final db = InMemoryVenueCacheDatabase();

    final repo = VenueSummaryCacheRepository(
      database: db,
      isOnline: () async => true,
      fetchRemote: () async => [
        CachedVenueSummary(id: 'v3', name: 'First Fetch Hub', cachedAt: now),
      ],
      ttl: const Duration(minutes: 15),
      nowProvider: () => now,
    );

    final result = await repo.loadVenues();
    expect(result.fromCache, isFalse);
    expect(result.isStale, isFalse);
    expect(result.venues.single.name, 'First Fetch Hub');
    expect((await db.readAll()).single.id, 'v3');
  });
}
