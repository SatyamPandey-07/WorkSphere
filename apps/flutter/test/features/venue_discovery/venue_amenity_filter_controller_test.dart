import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_amenity_filter_controller.dart';

class _InMemoryAmenityPreferencesStore
    implements AmenityFilterPreferencesStore {
  List<String> storedValues = const [];
  int readCalls = 0;
  int writeCalls = 0;

  @override
  Future<List<String>> readSelectedAmenities() async {
    readCalls += 1;
    return List<String>.of(storedValues);
  }

  @override
  Future<void> writeSelectedAmenities(List<String> values) async {
    writeCalls += 1;
    storedValues = List<String>.of(values);
  }
}

class _DeferredReadAmenityPreferencesStore
    implements AmenityFilterPreferencesStore {
  final completer = Completer<List<String>>();
  List<String> storedValues = const [];

  @override
  Future<List<String>> readSelectedAmenities() => completer.future;

  @override
  Future<void> writeSelectedAmenities(List<String> values) async {
    storedValues = List<String>.of(values);
  }
}

void main() {
  group('VenueAmenityFilterController', () {
    final venues = [
      _venue('quiet', noise: 40),
      _venue('gigabit', wifi: 1200),
      _venue('outlets', outlets: true),
      _venue('open', isOpen: true),
      _venue('all', noise: 35, wifi: 1500, outlets: true, isOpen: true),
      _venue('none', isOpen: false),
    ];

    test('toggles quiet-zone-only and 24/7 access together', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);
      final candidates = [
        const VenueSummary(
          id: 'both',
          name: 'Both',
          hasQuietZone: true,
          open24Hours: true,
        ),
        const VenueSummary(
          id: 'quiet',
          name: 'Quiet',
          hasQuietZone: true,
          open24Hours: false,
        ),
        const VenueSummary(id: 'always', name: 'Always', open24Hours: true),
        const VenueSummary(id: 'unknown', name: 'Unknown', isOpen: true),
      ];

      controller.toggle(VenueAmenity.quietZoneOnly);
      expect(controller.quietZoneOnly, isTrue);
      expect(
        controller.filterVenues(candidates).map((v) => v.id),
        ['both', 'quiet'],
      );
      controller.toggle(VenueAmenity.open24Hours);
      expect(controller.open24Hours, isTrue);
      expect(controller.filterVenues(candidates).map((v) => v.id), ['both']);
      expect(controller.queryParametersForSelection({})['amenities'],
          ['quiet-zone', 'open-24-hours']);
      controller.clear();
      expect(controller.quietZoneOnly, isFalse);
      expect(controller.open24Hours, isFalse);
    });

    test('matches explicit 24-hour metadata and ignores unknown hours', () {
      final controller = VenueAmenityFilterController(
        queryParameters: const {
          'amenities': ['quiet-zone-only,open-24-hours'],
        },
      );
      addTearDown(controller.dispose);
      expect(controller.quietZoneOnly, isTrue);
      expect(controller.open24Hours, isTrue);
      controller.toggle(VenueAmenity.quietZoneOnly);
      final candidates = [
        VenueSummary.fromJson({'id': 'hours', 'openingHours': '24/7'}),
        VenueSummary.fromJson({'id': 'flag', 'open24Hours': true}),
        const VenueSummary(
          id: 'label',
          name: 'Label',
          amenities: ['24/7 Access'],
        ),
        VenueSummary.fromJson({
          'id': 'closed',
          'open24Hours': false,
          'openingHours': '24/7',
        }),
        VenueSummary.fromJson({'id': 'partial', 'openingHours': 'Monday 24 hours'}),
        const VenueSummary(id: 'open', name: 'Open', isOpen: true),
      ];
      expect(controller.filterVenues(candidates).map((v) => v.id),
          ['hours', 'flag', 'label']);
    });

    test('counts active filters as they are toggled and cleared', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);
      var notifications = 0;
      controller.addListener(() => notifications += 1);

      expect(controller.activeFilterCount, 0);
      expect(controller.hasActiveFilters, isFalse);
      expect(controller.activeFilterCountLabel, isEmpty);

      controller.toggle(VenueAmenity.quietZone);
      expect(controller.activeFilterCount, 1);
      expect(controller.activeFilterCountLabel, '1 active amenity filter');

      controller.toggle(VenueAmenity.gigabitWifi);
      expect(controller.activeFilterCount, 2);
      expect(controller.hasActiveFilters, isTrue);
      expect(controller.activeFilterCountLabel, '2 active amenity filters');

      controller.toggle(VenueAmenity.quietZone);
      expect(controller.activeFilterCount, 1);

      controller.clear();
      expect(controller.activeFilterCount, 0);
      expect(controller.hasActiveFilters, isFalse);
      expect(notifications, 4);
    });

    test('counts filters restored from query parameters', () {
      final controller = VenueAmenityFilterController(
        queryParameters: const {
          'amenities': ['quiet-zone,power-outlets', 'quiet_zone'],
        },
      );
      addTearDown(controller.dispose);

      expect(controller.activeFilterCount, 2);
    });

    test('filters each individual amenity', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);

      const expectedVenueIds = <VenueAmenity, String>{
        VenueAmenity.quietZone: 'quiet',
        VenueAmenity.gigabitWifi: 'gigabit',
        VenueAmenity.powerOutlets: 'outlets',
        VenueAmenity.openNow: 'open',
      };
      for (final entry in expectedVenueIds.entries) {
        controller.toggle(entry.key);
        expect(
          controller.filterVenues(venues).map((venue) => venue.id),
          containsAll(<String>[entry.value, 'all']),
          reason: '${entry.key.name} should include matching venues',
        );
        expect(
          controller.filterVenues(venues),
          hasLength(2),
          reason: '${entry.key.name} should filter reactively',
        );
        controller.clear();
      }
    });

    test('combines multiple amenity filters', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);

      controller
        ..toggle(VenueAmenity.quietZone)
        ..toggle(VenueAmenity.gigabitWifi)
        ..toggle(VenueAmenity.powerOutlets);

      expect(
        controller.filterVenues(venues).map((venue) => venue.id),
        ['all'],
      );
    });

    test('filters open-now venues and combines with power outlets', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);

      controller.toggle(VenueAmenity.openNow);
      expect(
        controller.filterVenues(venues).map((venue) => venue.id),
        ['open', 'all'],
      );

      controller.toggle(VenueAmenity.powerOutlets);
      expect(
        controller.filterVenues(venues).map((venue) => venue.id),
        ['all'],
      );

      controller.clear();
      expect(controller.selectedAmenities, isEmpty);
      expect(controller.filterVenues(venues), venues);
    });

    test('clearing filters restores every venue', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);

      controller
        ..toggle(VenueAmenity.gigabitWifi)
        ..clear();

      expect(controller.selectedAmenities, isEmpty);
      expect(controller.filterVenues(venues), venues);
    });

    test('restores selected amenities from URL query parameters', () {
      final controller = VenueAmenityFilterController(
        queryParameters: const {
          'amenities': ['quiet-zone', 'power_outlets', 'open-now'],
        },
      );
      addTearDown(controller.dispose);

      expect(
        controller.selectedAmenities,
        {
          VenueAmenity.quietZone,
          VenueAmenity.powerOutlets,
          VenueAmenity.openNow,
        },
      );
    });

    test('updates query parameters while preserving unrelated values', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);
      const existing = <String, List<String>>{
        'category': ['cafe'],
        'tag': ['study', 'open-late'],
        'amenities': ['unsupported'],
      };

      controller
        ..toggle(VenueAmenity.powerOutlets)
        ..toggle(VenueAmenity.quietZone);

      expect(
        controller.queryParametersForSelection(existing),
        {
          'category': ['cafe'],
          'tag': ['study', 'open-late'],
          'amenities': ['quiet-zone', 'power-outlets'],
        },
      );

      controller.toggle(VenueAmenity.openNow);
      expect(
        controller.queryParametersForSelection(existing),
        {
          'category': ['cafe'],
          'tag': ['study', 'open-late'],
          'amenities': ['quiet-zone', 'power-outlets', 'open-now'],
        },
      );

      controller.clear();
      expect(
        controller.queryParametersForSelection(existing),
        {
          'category': ['cafe'],
          'tag': ['study', 'open-late'],
        },
      );
    });

    test('supplies identical filtered results to list and map consumers', () {
      final controller = VenueAmenityFilterController();
      addTearDown(controller.dispose);
      controller
        ..toggle(VenueAmenity.quietZone)
        ..toggle(VenueAmenity.gigabitWifi);

      final listResults = controller.filterVenues(venues);
      final mapResults = controller.filterVenues(venues);

      expect(mapResults, listResults);
      expect(listResults.map((venue) => venue.id), ['all']);
    });

    test('ignores unsupported values and deduplicates query values', () {
      final controller = VenueAmenityFilterController(
        queryParameters: const {
          'amenities': [
            'quiet-zone',
            'quiet-zone',
            'unsupported',
            'gigabit-wifi',
          ],
        },
      );
      addTearDown(controller.dispose);

      expect(
        controller.selectedAmenities,
        {VenueAmenity.quietZone, VenueAmenity.gigabitWifi},
      );
    });

    test('persists selected amenities and restores them across app restarts',
        () async {
      final store = _InMemoryAmenityPreferencesStore();
      final firstSession = VenueAmenityFilterController(
        preferencesStore: store,
      );

      firstSession
        ..toggle(VenueAmenity.quietZone)
        ..toggle(VenueAmenity.powerOutlets)
        ..toggle(VenueAmenity.openNow);
      await firstSession.flushPersistence();
      firstSession.dispose();

      expect(store.storedValues, ['quiet-zone', 'power-outlets', 'open-now']);

      final relaunchedSession = VenueAmenityFilterController(
        preferencesStore: store,
      );
      addTearDown(relaunchedSession.dispose);

      await relaunchedSession.restorePersistedFilters();

      expect(
        relaunchedSession.selectedAmenities,
        {
          VenueAmenity.quietZone,
          VenueAmenity.powerOutlets,
          VenueAmenity.openNow,
        },
      );
      expect(
        relaunchedSession.filterVenues(venues).map((venue) => venue.id),
        ['all'],
      );
    });

    test('clears persisted amenities when clear() is called', () async {
      final store = _InMemoryAmenityPreferencesStore()
        ..storedValues = ['gigabit-wifi'];
      final controller = VenueAmenityFilterController(
        preferencesStore: store,
      );

      await controller.restorePersistedFilters();
      expect(controller.selectedAmenities, {VenueAmenity.gigabitWifi});

      controller.clear();
      await controller.flushPersistence();
      controller.dispose();

      expect(store.storedValues, isEmpty);

      final restarted = VenueAmenityFilterController(
        preferencesStore: store,
      );
      addTearDown(restarted.dispose);
      await restarted.restorePersistedFilters();
      expect(restarted.selectedAmenities, isEmpty);
    });

    test('preserves explicit URL query amenities over persisted preferences',
        () async {
      final store = _InMemoryAmenityPreferencesStore()
        ..storedValues = ['quiet-zone', 'power-outlets'];
      final controller = VenueAmenityFilterController(
        queryParameters: const {
          'amenities': ['gigabit-wifi'],
        },
        preferencesStore: store,
      );
      addTearDown(controller.dispose);

      await controller.restorePersistedFilters();

      expect(controller.selectedAmenities, {VenueAmenity.gigabitWifi});
      expect(store.readCalls, 0);
    });

    test('does not overwrite local user toggle if restore finishes later',
        () async {
      final store = _DeferredReadAmenityPreferencesStore();
      final controller = VenueAmenityFilterController(
        preferencesStore: store,
      );
      addTearDown(controller.dispose);

      final restoreFuture = controller.restorePersistedFilters();
      controller.toggle(VenueAmenity.powerOutlets);

      store.completer.complete(const ['quiet-zone', 'gigabit-wifi']);
      await restoreFuture;
      await controller.flushPersistence();

      expect(controller.selectedAmenities, {VenueAmenity.powerOutlets});
      expect(store.storedValues, ['power-outlets']);
    });

    test('ignores unsupported persisted amenity values gracefully', () async {
      final store = _InMemoryAmenityPreferencesStore()
        ..storedValues = ['unknown-amenity', 'quiet_zone'];
      final controller = VenueAmenityFilterController(
        preferencesStore: store,
      );
      addTearDown(controller.dispose);

      await controller.restorePersistedFilters();

      expect(controller.selectedAmenities, {VenueAmenity.quietZone});
    });

    test(
      'discards stale async filter responses when filter chips change rapidly (#11116)',
      () async {
        final controller = VenueAmenityFilterController();
        addTearDown(controller.dispose);

        final firstQueryCompleter = Completer<List<VenueSummary>>();
        final secondQueryCompleter = Completer<List<VenueSummary>>();

        // 1. User selects Quiet Zone -> starts slow query #1
        controller.toggle(VenueAmenity.quietZone);
        final firstFuture = controller.runFilterQuery(
          (_) => firstQueryCompleter.future,
        );
        expect(controller.isQueryInFlight, isTrue);

        // 2. Before #1 completes, user rapidly switches to Gigabit WiFi -> starts query #2
        controller.toggle(VenueAmenity.quietZone);
        controller.toggle(VenueAmenity.gigabitWifi);
        final secondFuture = controller.runFilterQuery(
          (_) => secondQueryCompleter.future,
        );

        // 3. Query #2 finishes first with newer results
        secondQueryCompleter.complete(venues);
        final secondApplied = await secondFuture;

        expect(
          secondApplied?.map((v) => v.id),
          equals(['gigabit', 'all']),
        );
        expect(
          controller.filteredVenues.map((v) => v.id),
          equals(['gigabit', 'all']),
        );
        expect(controller.isQueryInFlight, isFalse);

        // 4. Stale query #1 finishes later with older results — must be discarded
        firstQueryCompleter.complete([_venue('quiet', noise: 40)]);
        final firstApplied = await firstFuture;

        expect(firstApplied, isNull);
        expect(
          controller.filteredVenues.map((v) => v.id),
          equals(['gigabit', 'all']),
        );
        expect(
          controller.selectedAmenities,
          equals({VenueAmenity.gigabitWifi}),
        );
      },
    );

    test(
      'rejects manual stale requestId commits after filter chips change (#11116)',
      () {
        final controller = VenueAmenityFilterController();
        addTearDown(controller.dispose);

        controller.toggle(VenueAmenity.powerOutlets);
        final staleRequestId = controller.beginFilterQuery();

        // Rapid filter change invalidates staleRequestId
        controller.clear();
        controller.toggle(VenueAmenity.quietZone);
        final latestRequestId = controller.beginFilterQuery();

        expect(
          controller.commitFilterQueryResults(staleRequestId, venues),
          isFalse,
        );
        expect(controller.filteredVenues, isEmpty);

        expect(
          controller.commitFilterQueryResults(latestRequestId, venues),
          isTrue,
        );
        expect(
          controller.filteredVenues.map((v) => v.id),
          equals(['quiet', 'all']),
        );
      },
    );
  });
}

VenueSummary _venue(
  String id, {
  double? noise,
  double? wifi,
  bool? outlets,
  bool? isOpen,
}) {
  return VenueSummary(
    id: id,
    name: id,
    avgNoiseLevel: noise,
    avgWifiSpeed: wifi,
    hasPowerOutlets: outlets,
    isOpen: isOpen,
  );
}
