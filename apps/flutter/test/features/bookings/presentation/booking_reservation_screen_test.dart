import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';
import 'package:worksphere_app/features/bookings/presentation/booking_reservation_screen.dart';

void main() {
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
