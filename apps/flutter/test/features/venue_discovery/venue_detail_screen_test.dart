import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_detail_screen.dart';

void main() {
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
