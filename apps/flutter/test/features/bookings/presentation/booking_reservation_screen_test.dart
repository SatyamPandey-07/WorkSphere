import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../../../lib/features/bookings/data/booking_connectivity.dart';
import '../../../lib/features/bookings/presentation/booking_reservation_screen.dart';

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
    await tester.pump();

    expect(find.byKey(const Key('offline-booking-banner')), findsOneWidget);
    expect(find.text('Queue Offline Draft'), findsOneWidget);

    connectivity.setOnline(true);
    await tester.pump();

    expect(find.byKey(const Key('offline-booking-banner')), findsNothing);
    expect(find.text('Confirm Reservation'), findsOneWidget);
  });
}
