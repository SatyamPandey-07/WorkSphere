import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as path;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:worksphere_app/features/bookings/data/booking_draft_store.dart';
import 'package:worksphere_app/features/bookings/domain/booking_draft.dart';

void main() {
  late Directory temporaryDirectory;
  late String databasePath;
  final stores = <SqliteBookingDraftStore>[];

  setUpAll(() {
    sqfliteFfiInit();
  });

  setUp(() async {
    temporaryDirectory =
        await Directory.systemTemp.createTemp('worksphere-draft-store-test-');
    databasePath = path.join(temporaryDirectory.path, 'booking-drafts.db');
    stores.clear();
  });

  tearDown(() async {
    for (final store in stores) {
      await store.close();
    }
    await temporaryDirectory.delete(recursive: true);
  });

  Future<SqliteBookingDraftStore> openStore() async {
    final store = await SqliteBookingDraftStore.open(
      databasePath: databasePath,
      databaseFactory: databaseFactoryFfi,
    );
    stores.add(store);
    return store;
  }

  Future<void> withRawDb(Future<void> Function(Database db) action) async {
    final db = await databaseFactoryFfi.openDatabase(databasePath);
    try {
      await action(db);
    } finally {
      await db.close();
    }
  }

  group('SqliteBookingDraftStore.enqueue', () {
    test('persists a new draft with pending status and generated key',
        () async {
      // Arrange
      final store = await openStore();

      // Act
      final draft = await store.enqueue(const {
        'venueId': 'venue-1',
        'guests': 2,
      });

      // Assert
      expect(draft.idempotencyKey, startsWith('booking_'));
      expect(draft.status, BookingDraftStatus.pending);
      expect(draft.attemptCount, 0);
      expect(draft.lastError, isNull);
      expect(draft.payload, {'venueId': 'venue-1', 'guests': 2});

      final listed = await store.listDrafts();
      expect(listed, hasLength(1));
      expect(listed.single.idempotencyKey, draft.idempotencyKey);
      expect(listed.single.payload, {'venueId': 'venue-1', 'guests': 2});
    });

    test('returns existing draft for duplicate key with identical payload',
        () async {
      // Arrange
      final store = await openStore();
      const payload = {'venueId': 'venue-dup', 'guests': 3};
      final first = await store.enqueue(payload, idempotencyKey: 'dup-key');

      // Act
      final second = await store.enqueue(payload, idempotencyKey: 'dup-key');

      // Assert
      expect(second.idempotencyKey, first.idempotencyKey);
      expect(second.createdAt, first.createdAt);
      expect(await store.listDrafts(), hasLength(1));
    });

    test('throws StateError when reusing an idempotency key with new payload',
        () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(
        const {'venueId': 'venue-1', 'guests': 1},
        idempotencyKey: 'shared-key',
      );

      // Act & Assert
      expect(
        () => store.enqueue(
          const {'venueId': 'venue-2', 'guests': 4},
          idempotencyKey: 'shared-key',
        ),
        throwsStateError,
      );
      expect(await store.listDrafts(), hasLength(1));
    });
  });

  group('SqliteBookingDraftStore.listDrafts', () {
    test('returns empty list when storage has no drafts', () async {
      // Arrange
      final store = await openStore();

      // Act
      final drafts = await store.listDrafts();

      // Assert
      expect(drafts, isEmpty);
    });

    test('returns multiple drafts ordered by createdAt ascending', () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(
        const {'venueId': 'v1'},
        idempotencyKey: 'k1',
      );
      await Future<void>.delayed(const Duration(milliseconds: 2));
      await store.enqueue(
        const {'venueId': 'v2'},
        idempotencyKey: 'k2',
      );

      // Act
      final drafts = await store.listDrafts();

      // Assert
      expect(drafts.map((d) => d.idempotencyKey).toList(), ['k1', 'k2']);
      expect(drafts.map((d) => d.payload['venueId']).toList(), ['v1', 'v2']);
    });
  });

  group('SqliteBookingDraftStore claim and state updates', () {
    test('claimNext claims earliest pending draft and sets lease', () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(const {'venueId': 'v1'}, idempotencyKey: 'k1');
      final now = DateTime.now().add(const Duration(seconds: 5));

      // Act
      final claimed = await store.claimNext(
        workerId: 'worker-a',
        now: now,
        leaseDuration: const Duration(minutes: 1),
      );

      // Assert
      expect(claimed, isNotNull);
      expect(claimed!.idempotencyKey, 'k1');
      expect(claimed.status, BookingDraftStatus.syncing);
    });

    test('markCompleted updates claimed draft and increments attemptCount',
        () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(const {'venueId': 'v1'}, idempotencyKey: 'k1');
      final now = DateTime.now().add(const Duration(seconds: 5));
      await store.claimNext(
        workerId: 'worker-a',
        now: now,
        leaseDuration: const Duration(minutes: 1),
      );

      // Act
      await store.markCompleted(
        idempotencyKey: 'k1',
        workerId: 'worker-a',
        now: now.add(const Duration(seconds: 1)),
      );

      // Assert
      final drafts = await store.listDrafts();
      expect(drafts.single.status, BookingDraftStatus.completed);
      expect(drafts.single.attemptCount, 1);
      expect(drafts.single.lastError, isNull);
    });

    test('scheduleRetry moves draft back to pending with retryAt and error',
        () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(const {'venueId': 'v1'}, idempotencyKey: 'k1');
      final now = DateTime.now().add(const Duration(seconds: 5));
      final retryAt = now.add(const Duration(minutes: 5));
      await store.claimNext(
        workerId: 'worker-a',
        now: now,
        leaseDuration: const Duration(minutes: 1),
      );

      // Act
      await store.scheduleRetry(
        idempotencyKey: 'k1',
        workerId: 'worker-a',
        now: now,
        retryAt: retryAt,
        error: 'temporary network failure',
      );

      // Assert
      final draft = (await store.listDrafts()).single;
      expect(draft.status, BookingDraftStatus.pending);
      expect(draft.attemptCount, 1);
      expect(draft.lastError, 'temporary network failure');
      expect(
        draft.nextAttemptAt.millisecondsSinceEpoch,
        retryAt.millisecondsSinceEpoch,
      );
    });

    test('markFailed updates status to failed and records error', () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(const {'venueId': 'v1'}, idempotencyKey: 'k1');
      final now = DateTime.now().add(const Duration(seconds: 5));
      await store.claimNext(
        workerId: 'worker-a',
        now: now,
        leaseDuration: const Duration(minutes: 1),
      );

      // Act
      await store.markFailed(
        idempotencyKey: 'k1',
        workerId: 'worker-a',
        now: now,
        error: 'permanent error',
      );

      // Assert
      final draft = (await store.listDrafts()).single;
      expect(draft.status, BookingDraftStatus.failed);
      expect(draft.attemptCount, 1);
      expect(draft.lastError, 'permanent error');
    });

    test('markCompleted throws StateError when lease is not owned by worker',
        () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(const {'venueId': 'v1'}, idempotencyKey: 'k1');
      final now = DateTime.now().add(const Duration(seconds: 5));
      await store.claimNext(
        workerId: 'worker-a',
        now: now,
        leaseDuration: const Duration(minutes: 1),
      );

      // Act & Assert
      expect(
        () => store.markCompleted(
          idempotencyKey: 'k1',
          workerId: 'worker-b',
          now: now,
        ),
        throwsStateError,
      );
    });
  });

  group('SqliteBookingDraftStore.nextWakeAt', () {
    test('returns null when there are no pending or syncing drafts', () async {
      // Arrange
      final store = await openStore();

      // Act & Assert
      expect(await store.nextWakeAt(), isNull);
    });

    test('returns earliest nextAttemptAt for pending drafts', () async {
      // Arrange
      final store = await openStore();
      final first = await store.enqueue(
        const {'venueId': 'v1'},
        idempotencyKey: 'k1',
      );
      await Future<void>.delayed(const Duration(milliseconds: 2));
      await store.enqueue(const {'venueId': 'v2'}, idempotencyKey: 'k2');

      // Act
      final wakeAt = await store.nextWakeAt();

      // Assert
      expect(
        wakeAt?.millisecondsSinceEpoch,
        first.nextAttemptAt.millisecondsSinceEpoch,
      );
    });
  });

  group('SqliteBookingDraftStore corrupted storage rows', () {
    test('throws FormatException for malformed JSON payload', () async {
      // Arrange
      final store = await openStore();
      await withRawDb((db) async {
        await db.insert('booking_drafts', {
          'idempotency_key': 'corrupt-json',
          'payload': '{not-valid-json',
          'status': 'pending',
          'created_at': 1000,
          'updated_at': 1000,
          'attempt_count': 0,
          'next_attempt_at': 1000,
        });
      });

      // Act & Assert
      expect(store.listDrafts, throwsFormatException);
    });

    test('throws FormatException for non-object JSON payload', () async {
      // Arrange
      final store = await openStore();
      await withRawDb((db) async {
        await db.insert('booking_drafts', {
          'idempotency_key': 'corrupt-array',
          'payload': '["not", "an", "object"]',
          'status': 'pending',
          'created_at': 1000,
          'updated_at': 1000,
          'attempt_count': 0,
          'next_attempt_at': 1000,
        });
      });

      // Act & Assert
      expect(store.listDrafts, throwsFormatException);
    });

    test('throws ArgumentError for unknown status value', () async {
      // Arrange
      final store = await openStore();
      await withRawDb((db) async {
        await db.insert('booking_drafts', {
          'idempotency_key': 'corrupt-status',
          'payload': '{"venueId":"v1"}',
          'status': 'unknown_status',
          'created_at': 1000,
          'updated_at': 1000,
          'attempt_count': 0,
          'next_attempt_at': 1000,
        });
      });

      // Act & Assert
      expect(store.listDrafts, throwsArgumentError);
    });

    test('throws when a corrupted row exists alongside a valid row', () async {
      // Arrange
      final store = await openStore();
      await store.enqueue(const {'venueId': 'valid'}, idempotencyKey: 'good');
      await withRawDb((db) async {
        await db.insert('booking_drafts', {
          'idempotency_key': 'bad',
          'payload': '{broken',
          'status': 'pending',
          'created_at': 2000,
          'updated_at': 2000,
          'attempt_count': 0,
          'next_attempt_at': 2000,
        });
      });

      // Act & Assert
      expect(store.listDrafts, throwsFormatException);
    });
  });
}
