import 'dart:async';

class CachedVenueSummary {
  const CachedVenueSummary({
    required this.id,
    required this.name,
    required this.cachedAt,
    this.address,
    this.wifiMbps,
    this.ambientNoiseDb,
  });

  final String id;
  final String name;
  final DateTime cachedAt;
  final String? address;
  final double? wifiMbps;
  final double? ambientNoiseDb;

  Map<String, Object?> toSqlMap() => {
        'id': id,
        'name': name,
        'cached_at_ms': cachedAt.millisecondsSinceEpoch,
        'address': address,
        'wifi_mbps': wifiMbps,
        'ambient_noise_db': ambientNoiseDb,
      };

  factory CachedVenueSummary.fromSqlMap(Map<String, Object?> row) {
    return CachedVenueSummary(
      id: (row['id'] ?? '').toString(),
      name: (row['name'] ?? '').toString(),
      cachedAt: DateTime.fromMillisecondsSinceEpoch(
        (row['cached_at_ms'] as int?) ?? 0,
      ),
      address: row['address']?.toString(),
      wifiMbps: (row['wifi_mbps'] as num?)?.toDouble(),
      ambientNoiseDb: (row['ambient_noise_db'] as num?)?.toDouble(),
    );
  }
}

/// Abstract SQLite-backed storage contract for cached venue summaries.
/// Wire to `sqflite` using the schema in [createTableSql].
abstract class VenueCacheDatabase {
  static const String tableName = 'cached_venue_summaries';

  static const String createTableSql = '''
CREATE TABLE IF NOT EXISTS $tableName (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cached_at_ms INTEGER NOT NULL,
  address TEXT,
  wifi_mbps REAL,
  ambient_noise_db REAL
);
''';

  Future<List<CachedVenueSummary>> readAll();
  Future<void> replaceAll(List<CachedVenueSummary> venues);
  Future<void> clear();
}

/// In-memory implementation of [VenueCacheDatabase] for unit tests and dev fallback.
class InMemoryVenueCacheDatabase implements VenueCacheDatabase {
  List<CachedVenueSummary> _rows = const [];

  @override
  Future<List<CachedVenueSummary>> readAll() async => List.of(_rows);

  @override
  Future<void> replaceAll(List<CachedVenueSummary> venues) async {
    _rows = List.of(venues);
  }

  @override
  Future<void> clear() async {
    _rows = const [];
  }
}

class VenueCacheLoadResult {
  const VenueCacheLoadResult({
    required this.venues,
    required this.fromCache,
    required this.isStale,
    this.backgroundRefreshScheduled = false,
  });

  final List<CachedVenueSummary> venues;
  final bool fromCache;
  final bool isStale;
  final bool backgroundRefreshScheduled;
}

/// Manages offline-first SQLite caching for VenueDiscoveryScreen with configurable TTL
/// and background refresh when connectivity is available.
class VenueSummaryCacheRepository {
  VenueSummaryCacheRepository({
    required VenueCacheDatabase database,
    required Future<List<CachedVenueSummary>> Function() fetchRemote,
    required Future<bool> Function() isOnline,
    this.ttl = const Duration(minutes: 15),
    DateTime Function()? nowProvider,
  })  : _database = database,
        _fetchRemote = fetchRemote,
        _isOnline = isOnline,
        _nowProvider = nowProvider ?? DateTime.now;

  final VenueCacheDatabase _database;
  final Future<List<CachedVenueSummary>> Function() _fetchRemote;
  final Future<bool> Function() _isOnline;
  final Duration ttl;
  final DateTime Function() _nowProvider;

  Future<void> _activeRefresh = Future<void>.value();

  /// Exposed for tests to await an in-flight background refresh deterministically.
  Future<void> get pendingRefresh => _activeRefresh;

  bool _isExpired(List<CachedVenueSummary> venues, DateTime now) {
    if (venues.isEmpty) return true;
    return venues.any((v) => now.difference(v.cachedAt) > ttl);
  }

  Future<VenueCacheLoadResult> loadVenues() async {
    final now = _nowProvider();
    final cached = await _database.readAll();
    final online = await _isOnline();

    if (!online) {
      return VenueCacheLoadResult(
        venues: cached,
        fromCache: true,
        isStale: _isExpired(cached, now),
        backgroundRefreshScheduled: false,
      );
    }

    if (cached.isNotEmpty) {
      final stale = _isExpired(cached, now);
      if (stale) {
        _scheduleBackgroundRefresh();
      }
      return VenueCacheLoadResult(
        venues: cached,
        fromCache: true,
        isStale: stale,
        backgroundRefreshScheduled: stale,
      );
    }

    // No cache yet and online: fetch synchronously and populate SQLite cache.
    final fresh = await _fetchRemote();
    final stamped = fresh
        .map(
          (v) => CachedVenueSummary(
            id: v.id,
            name: v.name,
            cachedAt: now,
            address: v.address,
            wifiMbps: v.wifiMbps,
            ambientNoiseDb: v.ambientNoiseDb,
          ),
        )
        .toList();
    await _database.replaceAll(stamped);

    return VenueCacheLoadResult(
      venues: stamped,
      fromCache: false,
      isStale: false,
      backgroundRefreshScheduled: false,
    );
  }

  void _scheduleBackgroundRefresh() {
    _activeRefresh = () async {
      try {
        final fresh = await _fetchRemote();
        final now = _nowProvider();
        final stamped = fresh
            .map(
              (v) => CachedVenueSummary(
                id: v.id,
                name: v.name,
                cachedAt: now,
                address: v.address,
                wifiMbps: v.wifiMbps,
                ambientNoiseDb: v.ambientNoiseDb,
              ),
            )
            .toList();
        await _database.replaceAll(stamped);
      } catch (_) {
        // Keep existing cached rows when background refresh fails.
      }
    }();
  }
}
