import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';

enum VenueAmenity {
  quietZone('quiet-zone', 'Quiet Zone'),
  gigabitWifi('gigabit-wifi', 'Gigabit WiFi'),
  powerOutlets('power-outlets', 'Power Outlets');

  const VenueAmenity(this.queryValue, this.label);

  final String queryValue;
  final String label;
}

abstract interface class AmenityFilterPreferencesStore {
  Future<List<String>> readSelectedAmenities();
  Future<void> writeSelectedAmenities(List<String> values);
}

class SecureStorageAmenityFilterPreferencesStore
    implements AmenityFilterPreferencesStore {
  SecureStorageAmenityFilterPreferencesStore({
    FlutterSecureStorage? storage,
    this.storageKey = defaultStorageKey,
  }) : _storage = storage ?? const FlutterSecureStorage();

  static const String defaultStorageKey =
      'worksphere.venue_discovery.selected_amenities';

  final FlutterSecureStorage _storage;
  final String storageKey;

  @override
  Future<List<String>> readSelectedAmenities() async {
    try {
      final raw = await _storage.read(key: storageKey);
      if (raw == null || raw.trim().isEmpty) {
        return const [];
      }
      final decoded = jsonDecode(raw);
      if (decoded is! List) {
        return const [];
      }
      return decoded.whereType<String>().toList(growable: false);
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<void> writeSelectedAmenities(List<String> values) async {
    try {
      if (values.isEmpty) {
        await _storage.delete(key: storageKey);
      } else {
        await _storage.write(
          key: storageKey,
          value: jsonEncode(values),
        );
      }
    } catch (_) {
      // Best-effort local persistence; keep filter UI responsive if unavailable.
    }
  }
}

class VenueAmenityFilterController extends ChangeNotifier {
  VenueAmenityFilterController({
    Map<String, List<String>> queryParameters = const {},
    AmenityFilterPreferencesStore? preferencesStore,
  })  : _preferencesStore = preferencesStore,
        _hasExplicitQueryAmenities =
            _hasExplicitAmenitiesParameter(queryParameters),
        _selectedAmenities = _parseAmenities(queryParameters);

  static const String queryParameter = 'amenities';

  final AmenityFilterPreferencesStore? _preferencesStore;
  final bool _hasExplicitQueryAmenities;
  Set<VenueAmenity> _selectedAmenities;
  bool _hasLocalMutation = false;
  bool _disposed = false;
  Future<void>? _pendingPersist;

  int _requestSequence = 0;
  int _activeQueryRequestId = 0;
  bool _isQueryInFlight = false;
  List<VenueSummary> _filteredVenues = const <VenueSummary>[];
  Object? _lastQueryError;

  Set<VenueAmenity> get selectedAmenities =>
      Set<VenueAmenity>.unmodifiable(_selectedAmenities);

  /// Number of active amenity filters, for the filter count badge.
  int get activeFilterCount => _selectedAmenities.length;

  /// Whether any amenity filter is active.
  bool get hasActiveFilters => _selectedAmenities.isNotEmpty;

  /// Accessible description of the active filters, e.g. "2 active amenity
  /// filters", or an empty string when none are active.
  String get activeFilterCountLabel => switch (activeFilterCount) {
        0 => '',
        1 => '1 active amenity filter',
        final count => '$count active amenity filters',
      };

  /// Monotonically increasing identifier of the latest filter query.
  int get currentRequestId => _requestSequence;

  /// Whether a filter/tile/cluster query is currently in flight.
  bool get isQueryInFlight => _isQueryInFlight;

  /// Latest non-stale filtered venue results committed for the active filter set.
  List<VenueSummary> get filteredVenues =>
      List<VenueSummary>.unmodifiable(_filteredVenues);

  /// Error captured from the latest active filter query, if any.
  Object? get lastQueryError => _lastQueryError;

  bool isSelected(VenueAmenity amenity) =>
      _selectedAmenities.contains(amenity);

  /// Advances the monotonic request ID and cancels any in-flight filter query
  /// so slower responses from superseded filter selections are discarded.
  int beginFilterQuery() {
    _requestSequence += 1;
    _activeQueryRequestId = _requestSequence;
    _isQueryInFlight = true;
    _lastQueryError = null;
    if (!_disposed) {
      notifyListeners();
    }
    return _activeQueryRequestId;
  }

  /// Explicit cancellation hook invoked whenever filter chips change rapidly.
  void cancelInFlightQueries() {
    if (_isQueryInFlight || _activeQueryRequestId != 0) {
      _requestSequence += 1;
      _activeQueryRequestId = _requestSequence;
      _isQueryInFlight = false;
    }
  }

  /// Executes an asynchronous MapLibre tile/cluster query guarded by a
  /// monotonic request ID. If filter chips change while [query] is running,
  /// stale responses are discarded and never overwrite newer results.
  Future<List<VenueSummary>?> runFilterQuery(
    Future<List<VenueSummary>> Function(Set<VenueAmenity> activeAmenities)
        query,
  ) async {
    final requestId = beginFilterQuery();
    final snapshot = Set<VenueAmenity>.unmodifiable(_selectedAmenities);

    try {
      final rawResults = await query(snapshot);
      if (_disposed || requestId != _activeQueryRequestId) {
        return null;
      }
      final applied = filterVenues(rawResults);
      _filteredVenues = applied;
      _isQueryInFlight = false;
      _lastQueryError = null;
      notifyListeners();
      return applied;
    } catch (error) {
      if (_disposed || requestId != _activeQueryRequestId) {
        return null;
      }
      _isQueryInFlight = false;
      _lastQueryError = error;
      notifyListeners();
      return null;
    }
  }

  /// Commits async results only if [requestId] matches the latest active query.
  bool commitFilterQueryResults(
    int requestId,
    Iterable<VenueSummary> results,
  ) {
    if (_disposed || requestId != _activeQueryRequestId) {
      return false;
    }
    _filteredVenues = filterVenues(results);
    _isQueryInFlight = false;
    _lastQueryError = null;
    notifyListeners();
    return true;
  }

  /// Restores persisted amenity filter selections from [_preferencesStore]
  /// unless explicit query parameters were provided or the user has already
  /// modified filters during startup.
  Future<void> restorePersistedFilters() async {
    final store = _preferencesStore;
    if (store == null || _disposed || _hasExplicitQueryAmenities) {
      return;
    }

    final requestId = ++_requestSequence;
    final List<String> persistedValues;
    try {
      persistedValues = await store.readSelectedAmenities();
    } catch (_) {
      return;
    }

    if (_disposed || _hasLocalMutation || requestId != _requestSequence) {
      return;
    }

    final restored = _parseAmenities(<String, List<String>>{
      queryParameter: persistedValues,
    });
    _setSelectedAmenities(restored, persist: false);
  }

  /// Awaits any in-flight persistence write.
  Future<void> flushPersistence() async {
    final pending = _pendingPersist;
    if (pending != null) {
      await pending;
    }
  }

  void toggle(VenueAmenity amenity) {
    _hasLocalMutation = true;
    final next = Set<VenueAmenity>.of(_selectedAmenities);
    if (!next.add(amenity)) {
      next.remove(amenity);
    }
    _setSelectedAmenities(next);
  }

  void clear() {
    _hasLocalMutation = true;
    _setSelectedAmenities({});
  }

  void updateFromQueryParameters(Map<String, List<String>> queryParameters) {
    if (_hasExplicitAmenitiesParameter(queryParameters)) {
      _hasLocalMutation = true;
    }
    _setSelectedAmenities(
      _parseAmenities(queryParameters),
      persist: _hasExplicitAmenitiesParameter(queryParameters),
    );
  }

  @override
  void dispose() {
    _disposed = true;
    _requestSequence += 1;
    _activeQueryRequestId = _requestSequence;
    _isQueryInFlight = false;
    super.dispose();
  }

  List<VenueSummary> filterVenues(Iterable<VenueSummary> venues) {
    return venues
        .where((venue) => _selectedAmenities.every(
              (amenity) => _hasAmenity(venue, amenity),
            ))
        .toList(growable: false);
  }

  Map<String, dynamic> queryParametersForSelection(
    Map<String, List<String>> existing,
  ) =>
      queryParametersWithSelection(
        existing,
        VenueAmenity.values
            .where(_selectedAmenities.contains)
            .map((amenity) => amenity.queryValue),
      );

  static Map<String, dynamic> queryParametersWithSelection(
    Map<String, List<String>> existing,
    Iterable<String> selectedValues,
  ) {
    final selected = _parseAmenities(
      <String, List<String>>{queryParameter: selectedValues.toList()},
    );
    final result = <String, dynamic>{
      for (final entry in existing.entries)
        if (entry.key != queryParameter) entry.key: entry.value,
    };
    if (selected.isNotEmpty) {
      result[queryParameter] = VenueAmenity.values
          .where(selected.contains)
          .map((amenity) => amenity.queryValue)
          .toList(growable: false);
    }
    return result;
  }

  void _setSelectedAmenities(
    Set<VenueAmenity> next, {
    bool persist = true,
  }) {
    final changed = !setEquals(_selectedAmenities, next);
    if (changed) {
      cancelInFlightQueries();
      _selectedAmenities = next;
      if (!_disposed) {
        notifyListeners();
      }
    }
    if (persist && changed) {
      _schedulePersist(
        VenueAmenity.values
            .where(_selectedAmenities.contains)
            .map((amenity) => amenity.queryValue)
            .toList(growable: false),
      );
    }
  }

  void _schedulePersist(List<String> values) {
    final store = _preferencesStore;
    if (store == null) {
      return;
    }
    final previous = _pendingPersist ?? Future<void>.value();
    _pendingPersist = previous.catchError((_) {}).then((_) async {
      try {
        await store.writeSelectedAmenities(values);
      } catch (_) {
        // Best-effort persistence.
      }
    });
    unawaited(_pendingPersist!);
  }

  static bool _hasExplicitAmenitiesParameter(
    Map<String, List<String>> queryParameters,
  ) {
    final values = queryParameters[queryParameter];
    return values != null &&
        values.any((value) => value.trim().isNotEmpty);
  }

  static Set<VenueAmenity> _parseAmenities(
    Map<String, List<String>> queryParameters,
  ) {
    final values = queryParameters[queryParameter] ?? const <String>[];
    final selected = <VenueAmenity>{};
    for (final rawValue in values) {
      for (final value in rawValue.split(',')) {
        final normalized = value.trim().toLowerCase().replaceAll('_', '-');
        for (final amenity in VenueAmenity.values) {
          if (normalized == amenity.queryValue) {
            selected.add(amenity);
          }
        }
      }
    }
    return selected;
  }

  static bool _hasAmenity(VenueSummary venue, VenueAmenity amenity) {
    switch (amenity) {
      case VenueAmenity.quietZone:
        return venue.hasQuietZone ??
            ((venue.avgNoiseLevel != null && venue.avgNoiseLevel! < 50) ||
                venue.hasAmenityLabel('quiet-zone'));
      case VenueAmenity.gigabitWifi:
        return venue.hasGigabitWifi ??
            ((venue.avgWifiSpeed != null && venue.avgWifiSpeed! >= 1000) ||
                venue.hasAmenityLabel('gigabit-wifi'));
      case VenueAmenity.powerOutlets:
        return venue.hasPowerOutlets ??
            venue.hasAmenityLabel('power-outlets');
    }
  }
}