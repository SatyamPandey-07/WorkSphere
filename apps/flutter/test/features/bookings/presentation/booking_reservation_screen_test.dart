import 'package:flutter/material.dart';
import 'dart:ui' show SemanticsAction, Tristate;

import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';
import 'package:worksphere_app/features/bookings/presentation/booking_reservation_screen.dart';

void main() {
  testWidgets('confirms or cancels the booking summary', (tester) async {
    final connectivity = StaticBookingConnectivity();
    addTearDown(connectivity.dispose);
    var submissions = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: BookingReservationScreen(
          connectivity: connectivity,
          venueName: 'Bandra Hub',
          startTime: DateTime(2027, 1, 1, 9),
          hourlyRate: 15,
          onSubmit: (_) => submissions++,
        ),
      ),
    );
    final submit = find.byKey(const Key('booking-submit-button'));
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(find.text('Confirm reservation'), findsOneWidget);
    expect(find.textContaining('Venue: Bandra Hub'), findsOneWidget);
    expect(find.textContaining('Estimated total: \$15.00'), findsWidgets);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(submissions, 0);
    await tester.tap(submit);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(submissions, 1);
  });

  testWidgets('exposes duration and submit labels, hints, and actions',
      (tester) async {
    final semantics = tester.ensureSemantics();
    addTearDown(semantics.dispose);
    final connectivity = StaticBookingConnectivity();
    addTearDown(connectivity.dispose);
    await tester.pumpWidget(
      MaterialApp(home: BookingReservationScreen(connectivity: connectivity)),
    );

    final duration = find.byKey(const Key('booking-duration-2'));
    var data = tester.getSemantics(duration).getSemanticsData();
    expect(data.label, contains('2 hours'));
    expect(data.hint, 'Select this booking duration');
    expect(data.hasAction(SemanticsAction.tap), isTrue);
    await tester.tap(duration);
    await tester.pumpAndSettle();
    data = tester.getSemantics(duration).getSemanticsData();
    expect(data.flagsCollection.isSelected, Tristate.isTrue);

    final submit = find.byKey(const Key('booking-submit-button'));
    data = tester.getSemantics(submit).getSemanticsData();
    expect(data.label, contains('Confirm Reservation'));
    expect(data.hint, 'Confirm this desk reservation');
    expect(data.hasAction(SemanticsAction.tap), isTrue);

    connectivity.setOnline(false);
    await tester.pumpAndSettle();
    data = tester.getSemantics(submit).getSemanticsData();
    expect(data.label, contains('Queue Offline Draft'));
    expect(data.hint, 'Save this reservation as an offline draft');
  });

  testWidgets('explains why an expired hold cannot be submitted',
      (tester) async {
    final semantics = tester.ensureSemantics();
    addTearDown(semantics.dispose);
    final connectivity = StaticBookingConnectivity();
    addTearDown(connectivity.dispose);
    final now = DateTime(2027, 1, 1);
    await tester.pumpWidget(
      MaterialApp(
        home: BookingReservationScreen(
          connectivity: connectivity,
          holdExpiresAt: now,
          nowProvider: () => now,
        ),
      ),
    );
    final data = tester
        .getSemantics(find.byKey(const Key('booking-submit-button')))
        .getSemanticsData();
    expect(data.hint, 'Select the seat again before continuing');
    expect(data.hasAction(SemanticsAction.tap), isFalse);
  });

  testWidgets('duration presets update the end time and cost preview',
      (tester) async {
    final connectivity = StaticBookingConnectivity();
    addTearDown(connectivity.dispose);
    final start = DateTime(2027, 1, 1, 9);
    final endTimes = <DateTime>[];
    await tester.pumpWidget(
      MaterialApp(
        home: BookingReservationScreen(
          connectivity: connectivity,
          startTime: start,
          hourlyRate: 12.5,
          onEndTimeChanged: endTimes.add,
        ),
      ),
    );

    expect(find.text('Estimated total: \$12.50'), findsOneWidget);
    final endLabel = find.byKey(const Key('booking-end-time'));
    var previousEnd = tester.widget<Text>(endLabel).data;
    final prices = {2: '25.00', 4: '50.00', 8: '100.00', 1: '12.50'};
    for (final entry in prices.entries) {
      final chip = find.byKey(Key('booking-duration-${entry.key}'));
      await tester.ensureVisible(chip);
      await tester.tap(chip);
      await tester.pumpAndSettle();
      expect(tester.widget<ChoiceChip>(chip).selected, isTrue);
      expect(endTimes.last, start.add(Duration(hours: entry.key)));
      expect(find.text('Estimated total: \$${entry.value}'), findsOneWidget);
      final currentEnd = tester.widget<Text>(endLabel).data;
      expect(currentEnd, isNot(previousEnd));
      previousEnd = currentEnd;
    }
    expect(find.text('Full Day (8h)'), findsOneWidget);
  });

  testWidgets('omits the cost when no hourly rate is available', (tester) async {
    final connectivity = StaticBookingConnectivity();
    addTearDown(connectivity.dispose);
    await tester.pumpWidget(
      MaterialApp(home: BookingReservationScreen(connectivity: connectivity)),
    );
    expect(find.byKey(const Key('booking-total-cost')), findsNothing);
    expect(find.byKey(const Key('booking-end-time')), findsOneWidget);
  });

  testWidgets('hides offline banner and shows Confirm Reservation when online',
      (tester) async {
    final connectivity = StaticBookingConnectivity(initialOnline: true);
    addTearDown(connectivity.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: BookingReservationScreen(connectivity: connectivity),
      ),
    );

    expect(find.byKey(const Key('offline-booking-banner')), findsNothing);
    expect(find.text('Confirm Reservation'), findsOneWidget);
  });

  testWidgets(
      'shows non-blocking offline banner and updates submit label when offline',
      (tester) async {
    final connectivity = StaticBookingConnectivity(initialOnline: false);
    addTearDown(connectivity.dispose);
    bool? submittedOnlineState;

    await tester.pumpWidget(
      MaterialApp(
        home: BookingReservationScreen(
          connectivity: connectivity,
          onSubmit: (isOnline) => submittedOnlineState = isOnline,
        ),
      ),
    );

    expect(find.byKey(const Key('offline-booking-banner')), findsOneWidget);
    expect(
      find.textContaining('queued as a draft'),
      findsOneWidget,
    );
    expect(find.text('Queue Offline Draft'), findsOneWidget);

    await tester.tap(find.byKey(const Key('booking-submit-button')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(submittedOnlineState, isFalse);
  });

  testWidgets('reacts dynamically when connectivity changes', (tester) async {
    final connectivity = StaticBookingConnectivity(initialOnline: true);
    addTearDown(connectivity.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: BookingReservationScreen(connectivity: connectivity),
      ),
    );

    expect(find.byKey(const Key('offline-booking-banner')), findsNothing);

    connectivity.setOnline(false);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('offline-booking-banner')), findsOneWidget);
    expect(find.text('Queue Offline Draft'), findsOneWidget);

    connectivity.setOnline(true);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('offline-booking-banner')), findsNothing);
    expect(find.text('Confirm Reservation'), findsOneWidget);
  });

  group('seat hold countdown', () {
    const badge = Key('seat-hold-countdown-badge');
    final start = DateTime.utc(2027, 1, 1, 9);
    late DateTime now;
    late StaticBookingConnectivity connectivity;

    setUp(() {
      now = start;
      connectivity = StaticBookingConnectivity();
    });
    tearDown(() => connectivity.dispose());

    Future<void> pumpScreen(
      WidgetTester tester, {
      DateTime? holdExpiresAt,
      VoidCallback? onHoldExpired,
      ValueChanged<bool>? onSubmit,
    }) =>
        tester.pumpWidget(
          MaterialApp(
            home: BookingReservationScreen(
              connectivity: connectivity,
              holdExpiresAt: holdExpiresAt,
              onHoldExpired: onHoldExpired,
              onSubmit: onSubmit,
              nowProvider: () => now,
            ),
          ),
        );

    Future<void> advance(WidgetTester tester, Duration duration) {
      now = now.add(duration);
      return tester.pump(duration);
    }

    bool canSubmit(WidgetTester tester) => tester
        .widget<ElevatedButton>(find.byKey(const Key('booking-submit-button')))
        .enabled;

    testWidgets('is hidden when no seat is held', (tester) async {
      await pumpScreen(tester);

      expect(find.byKey(badge), findsNothing);
      expect(canSubmit(tester), isTrue);
    });

    testWidgets('blocks submitting once the hold expires', (tester) async {
      var expiredCalls = 0;
      await pumpScreen(
        tester,
        holdExpiresAt: start.add(const Duration(seconds: 2)),
        onHoldExpired: () => expiredCalls++,
      );
      expect(find.text('Hold expires in 00:02'), findsOneWidget);
      expect(canSubmit(tester), isTrue);

      await advance(tester, const Duration(seconds: 1));
      expect(find.text('Hold expires in 00:01'), findsOneWidget);
      expect(canSubmit(tester), isTrue);

      await advance(tester, const Duration(seconds: 1));
      expect(find.text('Seat hold expired'), findsOneWidget);
      expect(find.textContaining('Select the seat again'), findsOneWidget);
      expect(canSubmit(tester), isFalse);
      expect(expiredCalls, 1);
    });

    testWidgets('a new hold allows submitting again', (tester) async {
      await pumpScreen(tester, holdExpiresAt: start);
      expect(canSubmit(tester), isFalse);

      await pumpScreen(
        tester,
        holdExpiresAt: start.add(const Duration(minutes: 10)),
      );

      expect(find.text('Hold expires in 10:00'), findsOneWidget);
      expect(canSubmit(tester), isTrue);
    });

    testWidgets('ignores a tap made after the hold ran out', (tester) async {
      var submitted = false;
      await pumpScreen(
        tester,
        holdExpiresAt: start.add(const Duration(seconds: 1)),
        onSubmit: (_) => submitted = true,
      );

      // The clock has passed the expiry but the badge has not ticked yet.
      now = start.add(const Duration(seconds: 5));
      await tester.tap(find.byKey(const Key('booking-submit-button')));
      await tester.pump();

      expect(submitted, isFalse);
      expect(canSubmit(tester), isFalse);
    });
  });
}
