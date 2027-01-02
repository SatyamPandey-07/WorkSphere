import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/bookings/data/booking_draft_store.dart';
import 'package:worksphere_app/features/bookings/domain/booking_draft.dart';
import 'package:worksphere_app/features/bookings/presentation/pending_draft_badge.dart';

class _FakePendingDraftStore implements BookingDraftStore {
  final ValueNotifier<int> _count = ValueNotifier<int>(0);

  @override
  ValueListenable<int> get pendingCountListenable => _count;

  void setPendingCount(int count) {
    _count.value = count;
  }

  void dispose() => _count.dispose();

  @override
  Future<BookingDraft> enqueue(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) =>
      throw UnimplementedError();

  @override
  Future<List<BookingDraft>> listDrafts() async => const [];

  @override
  Future<DateTime?> nextWakeAt() async => null;

  @override
  Future<BookingDraft?> claimNext({
    required String workerId,
    required DateTime now,
    required Duration leaseDuration,
  }) async =>
      null;

  @override
  Future<void> markCompleted({
    required String idempotencyKey,
    required String workerId,
    required DateTime now,
  }) async {}

  @override
  Future<void> releaseForForeground({
    required String idempotencyKey,
    required String workerId,
    required DateTime now,
  }) async {}

  @override
  Future<void> scheduleRetry({
    required String idempotencyKey,
    required String workerId,
    required DateTime now,
    required DateTime retryAt,
    required String error,
  }) async {}

  @override
  Future<void> markFailed({
    required String idempotencyKey,
    required String workerId,
    required DateTime now,
    required String error,
  }) async {}

  @override
  Future<void> markConflict({
    required String idempotencyKey,
    required String workerId,
    required DateTime now,
    required Map<String, dynamic> serverDetails,
    required String error,
  }) async {}

  Future<void> close() async {}
}

void main() {
  testWidgets('hides badge when pending count is 0 and updates reactively',
      (tester) async {
    final store = _FakePendingDraftStore();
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

    store.setPendingCount(2);
    await tester.pump();
    expect(find.byKey(const Key('pending-draft-badge')), findsOneWidget);
    expect(find.text('2'), findsOneWidget);

    store.setPendingCount(0);
    await tester.pump();
    expect(find.byKey(const Key('pending-draft-badge')), findsNothing);
  });
}
