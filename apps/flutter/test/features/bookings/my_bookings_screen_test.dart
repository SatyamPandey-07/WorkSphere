import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/bookings/presentation/my_bookings_screen.dart';

void main() {
  testWidgets('offers workspace discovery when there are no bookings',
      (tester) async {
    var opened = false;
    await tester.pumpWidget(
      MaterialApp(
        home: MyBookingsScreen(
          bookings: const [],
          onFindWorkspace: () => opened = true,
        ),
      ),
    );
    expect(find.text('No bookings yet'), findsOneWidget);
    await tester.tap(find.byKey(const Key('find-workspace')));
    expect(opened, isTrue);
  });

  final fixedNow = DateTime(2027, 1, 1, 10, 0, 0);

  List<BookingRecord> sampleBookings() => [
        BookingRecord(
          id: 'b1',
          venueName: 'Bandra Work Hub',
          seatLabel: 'Desk A4',
          startTime: fixedNow.add(const Duration(hours: 2)),
          endTime: fixedNow.add(const Duration(hours: 5)),
          status: BookingStatus.upcoming,
        ),
        BookingRecord(
          id: 'b2',
          venueName: 'Lower Parel Lounge',
          seatLabel: 'Pod 2',
          startTime: fixedNow.add(const Duration(minutes: 30)),
          endTime: fixedNow.add(const Duration(hours: 3)),
          status: BookingStatus.activeHold,
          holdExpiresAt: fixedNow.add(const Duration(minutes: 12, seconds: 5)),
        ),
        BookingRecord(
          id: 'b3',
          venueName: 'Powai Studio',
          startTime: fixedNow.subtract(const Duration(days: 2)),
          endTime: fixedNow.subtract(const Duration(days: 2, hours: -3)),
          status: BookingStatus.past,
        ),
        BookingRecord(
          id: 'b4',
          venueName: 'Andheri Desk Lab',
          startTime: fixedNow.subtract(const Duration(days: 1)),
          endTime: fixedNow.subtract(const Duration(days: 1, hours: -2)),
          status: BookingStatus.cancelled,
        ),
      ];

  test('formatCountdown formats minutes/seconds and expired state', () {
    expect(formatCountdown(const Duration(minutes: 12, seconds: 5)), '12:05');
    expect(formatCountdown(Duration.zero), 'Expired');
    expect(formatCountdown(const Duration(seconds: -5)), 'Expired');
  });

  testWidgets('renders upcoming, active-hold countdown, past, and cancelled tabs',
      (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: MyBookingsScreen(
          bookings: sampleBookings(),
          nowProvider: () => fixedNow,
        ),
      ),
    );

    expect(find.text('Bandra Work Hub'), findsOneWidget);

    await tester.tap(find.text('Active Hold'));
    await tester.pumpAndSettle();
    expect(find.text('Lower Parel Lounge'), findsOneWidget);
    expect(find.text('Hold expires in 12:05'), findsOneWidget);

    await tester.tap(find.text('Past'));
    await tester.pumpAndSettle();
    expect(find.text('Powai Studio'), findsOneWidget);

    await tester.tap(find.text('Cancelled'));
    await tester.pumpAndSettle();
    expect(find.text('Andheri Desk Lab'), findsOneWidget);
  });

  testWidgets('cancelling a booking shows confirmation dialog and updates state',
      (tester) async {
    String? cancelledId;

    await tester.pumpWidget(
      MaterialApp(
        home: MyBookingsScreen(
          bookings: sampleBookings(),
          nowProvider: () => fixedNow,
          onCancelBooking: (id) async {
            cancelledId = id;
          },
        ),
      ),
    );

    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(find.text('Cancel Booking'), findsOneWidget);

    await tester.tap(find.text('Confirm Cancel'));
    await tester.pumpAndSettle();

    expect(cancelledId, 'b1');
    expect(find.text('No upcoming bookings.'), findsOneWidget);

    await tester.tap(find.text('Cancelled'));
    await tester.pumpAndSettle();
    expect(find.text('Bandra Work Hub'), findsOneWidget);
  });
}
