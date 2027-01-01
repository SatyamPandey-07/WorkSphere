import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/bookings/presentation/seat_hold_countdown_badge.dart';

void main() {
  final start = DateTime.utc(2027, 1, 1, 9);
  late DateTime now;
  late int expiredCalls;

  setUp(() {
    now = start;
    expiredCalls = 0;
  });

  Future<void> pumpBadge(WidgetTester tester, Duration remaining) =>
      tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SeatHoldCountdownBadge(
              expiresAt: start.add(remaining),
              onExpired: () => expiredCalls++,
              nowProvider: () => now,
            ),
          ),
        ),
      );

  Future<void> advance(WidgetTester tester, Duration duration) {
    now = now.add(duration);
    return tester.pump(duration);
  }

  Color? background(WidgetTester tester) {
    final container = tester.widget<Container>(
      find.descendant(
        of: find.byType(SeatHoldCountdownBadge),
        matching: find.byType(Container),
      ),
    );
    return (container.decoration! as BoxDecoration).color;
  }

  testWidgets('counts down every second', (tester) async {
    await pumpBadge(tester, const Duration(minutes: 1, seconds: 1));
    expect(find.text('Hold expires in 01:01'), findsOneWidget);

    await advance(tester, const Duration(seconds: 1));
    expect(find.text('Hold expires in 01:00'), findsOneWidget);

    await advance(tester, const Duration(seconds: 1));
    expect(find.text('Hold expires in 00:59'), findsOneWidget);
  });

  testWidgets('does not expire before the exact expiry time', (tester) async {
    await pumpBadge(tester, const Duration(milliseconds: 1500));
    expect(find.text('Hold expires in 00:02'), findsOneWidget);

    await advance(tester, const Duration(milliseconds: 1499));
    expect(find.text('Hold expires in 00:01'), findsOneWidget);
    expect(expiredCalls, 0);

    await advance(tester, const Duration(milliseconds: 1));
    expect(find.text('Seat hold expired'), findsOneWidget);
    expect(expiredCalls, 1);
  });

  testWidgets('stops its timer after reporting expiry once', (tester) async {
    await pumpBadge(tester, const Duration(seconds: 1));
    await advance(tester, const Duration(seconds: 1));
    await advance(tester, const Duration(minutes: 5));

    expect(find.byIcon(Icons.timer_off_outlined), findsOneWidget);
    expect(expiredCalls, 1);
    // flutter_test fails this test if a timer is still pending here.
  });

  testWidgets('catches up with the clock after a suspension', (tester) async {
    await pumpBadge(tester, const Duration(minutes: 10));

    // Four minutes pass while timers are paused, then a single tick runs.
    now = start.add(const Duration(minutes: 4));
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Hold expires in 06:00'), findsOneWidget);
  });

  testWidgets('shows an already expired hold without reporting it', (
    tester,
  ) async {
    await pumpBadge(tester, const Duration(seconds: -5));

    expect(find.text('Seat hold expired'), findsOneWidget);
    expect(expiredCalls, 0);
  });

  testWidgets('restarts when the hold is extended', (tester) async {
    await pumpBadge(tester, const Duration(seconds: 2));
    await pumpBadge(tester, const Duration(minutes: 2));
    expect(find.text('Hold expires in 02:00'), findsOneWidget);

    await advance(tester, const Duration(seconds: 2));
    expect(find.text('Hold expires in 01:58'), findsOneWidget);
    expect(expiredCalls, 0);
  });

  testWidgets('cancels its timer when removed', (tester) async {
    await pumpBadge(tester, const Duration(seconds: 2));
    await tester.pumpWidget(const SizedBox());

    await advance(tester, const Duration(seconds: 5));
    expect(tester.takeException(), isNull);
    expect(expiredCalls, 0);
  });

  testWidgets('changes color as the hold runs out', (tester) async {
    final expected = {
      const Duration(seconds: 301): Colors.green.shade100,
      const Duration(seconds: 300): Colors.amber.shade100,
      const Duration(seconds: 120): Colors.amber.shade100,
      const Duration(seconds: 119): Colors.red.shade100,
      Duration.zero: Colors.red.shade100,
    };
    for (final MapEntry(key: remaining, value: color) in expected.entries) {
      await pumpBadge(tester, remaining);
      expect(background(tester), color, reason: '$remaining left');
    }
  });

  testWidgets('announces only the expiry to screen readers', (tester) async {
    final semantics = tester.ensureSemantics();
    await pumpBadge(tester, const Duration(seconds: 1));
    expect(
      tester.getSemantics(find.byType(SeatHoldCountdownBadge)),
      matchesSemantics(label: 'Hold expires in 00:01'),
    );

    await advance(tester, const Duration(seconds: 1));
    expect(
      tester.getSemantics(find.byType(SeatHoldCountdownBadge)),
      matchesSemantics(label: 'Seat hold expired', isLiveRegion: true),
    );
    semantics.dispose();
  });

  testWidgets('fits a narrow screen with large text', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(3)),
          child: Center(
            child: SizedBox(
              width: 200,
              child: SeatHoldCountdownBadge(
                expiresAt: start.add(const Duration(minutes: 10)),
                nowProvider: () => now,
              ),
            ),
          ),
        ),
      ),
    );
    expect(tester.takeException(), isNull);
  });
}
