import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/bookings/data/booking_draft_store.dart';
import 'package:worksphere_app/features/bookings/presentation/pending_draft_badge.dart';

void main() {
  testWidgets('hides badge when pending count is 0 and updates reactively',
      (tester) async {
    final store = BookingDraftStore();
    addTearDown(store.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          appBar: AppBar(
            title: const Text('Bookings'),
            actions: [PendingDraftBadge(store: store)],
          ),
        ),
      ),
    );

    expect(find.byKey(const Key('pending-draft-badge')), findsNothing);
    expect(store.pendingCount, 0);

    store.addDraft(
      BookingDraft(id: 'd1', venueId: 'v1', createdAt: DateTime(2026, 12, 24)),
    );
    await tester.pump();

    expect(store.pendingCount, 1);
    expect(find.byKey(const Key('pending-draft-badge')), findsOneWidget);
    expect(find.text('1'), findsOneWidget);

    store.addDraft(
      BookingDraft(id: 'd2', venueId: 'v2', createdAt: DateTime(2026, 12, 24)),
    );
    await tester.pump();

    expect(store.pendingCount, 2);
    expect(find.text('2'), findsOneWidget);

    store.markSynced('d1');
    await tester.pump();

    expect(store.pendingCount, 1);
    expect(find.text('1'), findsOneWidget);

    store.markSynced('d2');
    await tester.pump();

    expect(store.pendingCount, 0);
    expect(find.byKey(const Key('pending-draft-badge')), findsNothing);
  });
}
