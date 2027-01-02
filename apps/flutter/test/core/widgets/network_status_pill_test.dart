import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/core/widgets/network_status_pill.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';

void main() {
  testWidgets('updates the app bar pill when connectivity changes', (tester) async {
    final connectivity = StaticBookingConnectivity();
    addTearDown(connectivity.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          appBar: AppBar(
            title: const Text('Discovery'),
            actions: [NetworkStatusPill(connectivity: connectivity)],
          ),
        ),
      ),
    );
    expect(find.text('Online'), findsOneWidget);
    connectivity.setOnline(false);
    await tester.pump();
    expect(find.text('Offline'), findsOneWidget);
    connectivity.setOnline(true);
    await tester.pump();
    expect(find.text('Online'), findsOneWidget);
  });
}
