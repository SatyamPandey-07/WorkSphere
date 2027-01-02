import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_detail_screen.dart';

void main() {
  for (final scenario in [
    (
      name: 'all amenities',
      venue: const VenueDetailData(
        id: 'v1',
        name: 'Hub',
        wifiMbps: 100,
        powerOutlets: ['AC'],
        hasQuietZone: true,
        isPetFriendly: true,
      ),
      icons: [Icons.wifi, Icons.power, Icons.volume_off, Icons.pets],
    ),
    (
      name: 'no reported amenities',
      venue: const VenueDetailData(id: 'v1', name: 'Hub'),
      icons: <IconData>[],
    ),
    (
      name: 'partial amenities',
      venue: const VenueDetailData(
        id: 'v1',
        name: 'Hub',
        wifiQuality: 'Good',
        isPetFriendly: true,
      ),
      icons: [Icons.wifi, Icons.pets],
    ),
  ]) {
    testWidgets('shows amenity chips for ${scenario.name}', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: VenueDetailScreen(
            venueId: 'v1',
            initialVenue: scenario.venue,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byType(Chip), findsNWidgets(scenario.icons.length));
      const labels = {
        Icons.wifi: 'WiFi',
        Icons.power: 'Outlets',
        Icons.volume_off: 'Quiet Zone',
        Icons.pets: 'Pets',
      };
      for (final entry in labels.entries) {
        expect(
          find.descendant(
            of: find.byType(Chip),
            matching: find.byIcon(entry.key),
          ),
          scenario.icons.contains(entry.key) ? findsOneWidget : findsNothing,
        );
        expect(
          find.descendant(
            of: find.byType(Chip),
            matching: find.text(entry.value),
          ),
          scenario.icons.contains(entry.key) ? findsOneWidget : findsNothing,
        );
      }
    });
  }

  testWidgets('shows loading indicator while fetching', (tester) async {
    final completer = Completer<VenueDetailData?>();
    await tester.pumpWidget(
      MaterialApp(
        home: VenueDetailScreen(
          venueId: 'v1',
          loadVenue: (_) => completer.future,
        ),
      ),
    );
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
  });

  testWidgets('shows error state and retry button on failure', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: VenueDetailScreen(
          venueId: 'v1',
          loadVenue: (_) async => throw Exception('network error'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Failed to load venue details.'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
  });

  testWidgets('shows empty fallback when venue is null', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: VenueDetailScreen(
          venueId: 'v1',
          loadVenue: (_) async => null,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('No venue details available.'), findsOneWidget);
  });

  testWidgets('renders full venue metadata and badges', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: VenueDetailScreen(
          venueId: 'v1',
          initialVenue: const VenueDetailData(
            id: 'v1',
            name: 'Quiet Desk Hub',
            wifiMbps: 150,
            wifiQuality: 'Excellent',
            powerOutlets: ['USB-C', 'AC'],
            ambientNoiseDb: 38,
            hasQuietZone: true,
            hasPhoneBooth: true,
            lighting: 'Warm natural',
            openingHours: '08:00 - 22:00',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Quiet Desk Hub'), findsOneWidget);
    expect(find.text('150 Mbps (Excellent)'), findsOneWidget);
    expect(find.text('USB-C, AC'), findsOneWidget);
    expect(find.text('38 dB'), findsOneWidget);
    expect(find.text('Quiet Zone'), findsOneWidget);
    expect(find.text('Phone Booth'), findsOneWidget);
    expect(find.text('Warm natural'), findsOneWidget);
    expect(find.text('08:00 - 22:00'), findsOneWidget);
  });
}
