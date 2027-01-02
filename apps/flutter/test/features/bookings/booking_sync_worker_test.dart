import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as path;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:worksphere_app/features/bookings/data/booking_draft_store.dart';
import 'package:worksphere_app/features/bookings/data/booking_reservation_api.dart';
import 'package:worksphere_app/features/bookings/data/booking_sync_worker.dart';
import 'package:worksphere_app/features/bookings/domain/booking_draft.dart';

void main() {
  late Directory temporaryDirectory;
  final stores = <SqliteBookingDraftStore>[];
  final workers = <BookingSyncWorker>[];
  final connectivityStreams = <StreamController<bool>>[];

  setUpAll(() {
    sqfliteFfiInit();
  });

  setUp(() async {
    temporaryDirectory =
        await Directory.systemTemp.createTemp('worksphere-booking-queue-');
    stores.clear();
    workers.clear();
    connectivityStreams.clear();
  });

  tearDown(() async {
    for (final worker in workers) {
      worker.dispose();
    }
    for (final stream in connectivityStreams) {
      await stream.close();
    }
    for (final store in stores) {
      await store.close();
    }
    await temporaryDirectory.delete(recursive: true);
  });

  Future<SqliteBookingDraftStore> openStore() async {
    final store = await SqliteBookingDraftStore.open(
      databasePath: path.join(temporaryDirectory.path, 'booking-drafts.db'),
      databaseFactory: databaseFactoryFfi,
    );
    stores.add(store);
    return store;
  }

  StreamController<bool> makeConnectivity() {
    final stream = StreamController<bool>.broadcast(sync: true);
    connectivityStreams.add(stream);
    return stream;
  }

  BookingSyncWorker makeWorker({
    required SqliteBookingDraftStore store,
    required FakeReservationApi api,
    required Stream<bool> connectivity,
    int maxAttempts = 3,
    Duration retryBaseDelay = const Duration(milliseconds: 5),
    Duration connectivityDebounce = const Duration(milliseconds: 10),
  }) {
    final worker = BookingSyncWorker(
      store: store,
      api: api,
      connectivityChanges: connectivity,
      maxAttempts: maxAttempts,
      retryBaseDelay: retryBaseDelay,
      connectivityDebounce: connectivityDebounce,
      workerId: 'test-worker-${workers.length}',
    );
    workers.add(worker);
    return worker;
  }

  Future<BookingDraft> waitForStatus(
    SqliteBookingDraftStore store,
    String key,
    BookingDraftStatus status,
  ) async {
    for (var attempt = 0; attempt < 100; attempt++) {
      final drafts = await store.listDrafts();
      for (final draft in drafts) {
        if (draft.idempotencyKey == key && draft.status == status) {
          return draft;
        }
      }
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    fail('Draft $key did not reach $status.');
  }

  test('persists offline reservation drafts in SQLite', () async {
    final store = await openStore();
    final draft = await store.enqueue(
      const {'venueId': 'venue-1', 'guests': 2},
      idempotencyKey: 'booking-key-offline',
    );

    expect(draft.status, BookingDraftStatus.pending);
    final saved = await store.listDrafts();
    expect(saved, hasLength(1));
    expect(saved.single.idempotencyKey, 'booking-key-offline');
    expect(saved.single.payload['venueId'], 'venue-1');
  });

  test('replays queued reservations when connectivity returns', () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi();
    final worker = makeWorker(
      store: store,
      api: api,
      connectivity: connectivity.stream,
    );
    final draft = await worker.enqueueReservation(
      const {'venueId': 'venue-2', 'guests': 1},
    );

    expect((await store.listDrafts()).single.status, BookingDraftStatus.pending);
    connectivity.add(true);
    final completed = await waitForStatus(
      store,
      draft.idempotencyKey,
      BookingDraftStatus.completed,
    );

    expect(api.keys, [draft.idempotencyKey]);
    expect(completed.status, BookingDraftStatus.completed);
  });

  test('debounces offline-to-online transitions and ignores online-to-online',
      () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi();
    final worker = makeWorker(
      store: store,
      api: api,
      connectivity: connectivity.stream,
      connectivityDebounce: const Duration(milliseconds: 20),
    );
    final draft = await worker.enqueueReservation(const {'venueId': 'venue-2a'});

    connectivity.add(false);
    connectivity.add(true);
    connectivity.add(true);
    connectivity.add(true);
    await waitForStatus(store, draft.idempotencyKey, BookingDraftStatus.completed);

    expect(api.keys, [draft.idempotencyKey]);
  });

  test('cancels a pending restoration sync when connectivity drops', () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi();
    final worker = makeWorker(
      store: store,
      api: api,
      connectivity: connectivity.stream,
      connectivityDebounce: const Duration(milliseconds: 40),
    );
    final draft = await worker.enqueueReservation(const {'venueId': 'venue-2c'});

    connectivity.add(false);
    connectivity.add(true);
    connectivity.add(false);
    await Future<void>.delayed(const Duration(milliseconds: 60));

    expect(api.keys, isEmpty);
    expect((await store.listDrafts()).single.idempotencyKey, draft.idempotencyKey);
  });

  test('does not start a second sync while the first is active', () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi(blockRequest: true);
    final worker = makeWorker(store: store, api: api, connectivity: connectivity.stream);
    final draft = await worker.enqueueReservation(const {'venueId': 'venue-2b'});

    connectivity.add(false);
    connectivity.add(true);
    await api.requestStarted.future;
    connectivity.add(false);
    connectivity.add(true);
    await Future<void>.delayed(const Duration(milliseconds: 30));

    expect(api.keys, [draft.idempotencyKey]);
    api.finishRequest.complete();
    await waitForStatus(store, draft.idempotencyKey, BookingDraftStatus.completed);
  });

  test('handles connectivity errors and disposes the subscription', () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final worker = makeWorker(store: store, api: FakeReservationApi(), connectivity: connectivity.stream);

    connectivity.addError(StateError('stream interrupted'));
    await Future<void>.delayed(Duration.zero);
    expect(worker.connectivityError, 'Connectivity status is unavailable.');

    worker.dispose();
    connectivity.add(true);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(worker.isSyncing, isFalse);
  });

  test('recovers drafts after reopening the persistent store', () async {
    final firstStore = await openStore();
    final draft = await firstStore.enqueue(
      const {'venueId': 'venue-3'},
      idempotencyKey: 'booking-key-restart',
    );
    await firstStore.close();
    stores.remove(firstStore);

    final reopenedStore = await openStore();
    final recovered = await reopenedStore.listDrafts();

    expect(recovered, hasLength(1));
    expect(recovered.single.idempotencyKey, draft.idempotencyKey);
    expect(recovered.single.payload['venueId'], 'venue-3');
    expect(recovered.single.status, BookingDraftStatus.pending);
  });

  test('preserves the idempotency key when retrying after a lost response',
      () async {
    final firstStore = await openStore();
    final original = await firstStore.enqueue(
      const {'venueId': 'venue-4'},
      idempotencyKey: 'booking-key-retry',
    );
    await firstStore.close();
    stores.remove(firstStore);

    final reopenedStore = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi(
      outcomes: [const SocketException('response lost'), null],
      simulateIdempotentRemoteCreation: true,
    );
    makeWorker(
      store: reopenedStore,
      api: api,
      connectivity: connectivity.stream,
      retryBaseDelay: const Duration(milliseconds: 1),
    );
    connectivity.add(true);

    final completed = await waitForStatus(
      reopenedStore,
      original.idempotencyKey,
      BookingDraftStatus.completed,
    );

    expect(api.keys, ['booking-key-retry', 'booking-key-retry']);
    expect(api.remoteCreationCount, 1);
    expect(completed.idempotencyKey, original.idempotencyKey);
  });

  test('retries transient API errors and completes on a later attempt',
      () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi(
      outcomes: [
        const BookingReservationApiException(
          statusCode: 503,
          isTransient: true,
        ),
        null,
      ],
    );
    final worker = makeWorker(
      store: store,
      api: api,
      connectivity: connectivity.stream,
      retryBaseDelay: const Duration(milliseconds: 1),
    );
    final draft = await worker.enqueueReservation(
      const {'venueId': 'venue-5'},
    );
    connectivity.add(true);

    final completed = await waitForStatus(
      store,
      draft.idempotencyKey,
      BookingDraftStatus.completed,
    );

    expect(api.keys, [draft.idempotencyKey, draft.idempotencyKey]);
    expect(completed.attemptCount, 2);
  });

  test('concurrent workers do not process the same draft twice', () async {
    final store = await openStore();
    final draft = await store.enqueue(
      const {'venueId': 'venue-6'},
      idempotencyKey: 'booking-key-concurrent',
    );
    final connectivityA = makeConnectivity();
    final connectivityB = makeConnectivity();
    final apiA = FakeReservationApi(blockRequest: true);
    final apiB = FakeReservationApi();
    makeWorker(
      store: store,
      api: apiA,
      connectivity: connectivityA.stream,
    );
    final workerB = makeWorker(
      store: store,
      api: apiB,
      connectivity: connectivityB.stream,
    );
    connectivityA.add(true);
    await apiA.requestStarted.future;
    connectivityB.add(true);
    await workerB.syncNow();

    expect(apiA.keys, [draft.idempotencyKey]);
    expect(apiB.keys, isEmpty);

    apiA.finishRequest.complete();
    await waitForStatus(store, draft.idempotencyKey, BookingDraftStatus.completed);
  });

  test('marks permanent API errors failed without retrying', () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi(
      outcomes: [
        const BookingReservationApiException(
          statusCode: 400,
          isTransient: false,
        ),
      ],
    );
    final worker = makeWorker(
      store: store,
      api: api,
      connectivity: connectivity.stream,
    );
    final draft = await worker.enqueueReservation(
      const {'venueId': 'venue-7'},
    );
    connectivity.add(true);

    final failed = await waitForStatus(
      store,
      draft.idempotencyKey,
      BookingDraftStatus.failed,
    );

    expect(api.keys, [draft.idempotencyKey]);
    expect(failed.lastError, contains('HTTP 400'));
  });

  test('marks booking validation errors failed immediately without retrying',
      () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi(
      outcomes: [
        BookingValidationException.value(
          -10,
          'amount',
          'Booking amount must be non-negative.',
        ),
      ],
    );
    final worker = makeWorker(
      store: store,
      api: api,
      connectivity: connectivity.stream,
      maxAttempts: 3,
      retryBaseDelay: const Duration(milliseconds: 1),
    );
    final draft = await worker.enqueueReservation(
      const {'venueId': 'venue-invalid', 'amount': -10},
    );
    connectivity.add(true);

    final failed = await waitForStatus(
      store,
      draft.idempotencyKey,
      BookingDraftStatus.failed,
    );
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(api.keys, [draft.idempotencyKey]);
    expect(failed.attemptCount, 1);
    expect(failed.lastError, 'Booking amount must be non-negative.');
    expect(failed.lastError, isNot(contains('Network request failed')));
  });

  test('dead-letters a draft once transient retries hit maxAttempts', () async {
    final store = await openStore();
    final connectivity = makeConnectivity();
    final api = FakeReservationApi(
      outcomes: List<Object?>.filled(
        10,
        const BookingReservationApiException(
          statusCode: 503,
          isTransient: true,
        ),
      ),
    );
    final worker = makeWorker(
      store: store,
      api: api,
      connectivity: connectivity.stream,
      maxAttempts: 3,
      retryBaseDelay: const Duration(milliseconds: 1),
    );
    final draft = await worker.enqueueReservation(const {'venueId': 'venue-9'});
    connectivity.add(true);

    final failed = await waitForStatus(
      store,
      draft.idempotencyKey,
      BookingDraftStatus.failed,
    );
    // Give any stray retry timer a chance to fire before checking the count.
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(api.keys, List<String>.filled(3, draft.idempotencyKey));
    expect(failed.attemptCount, 3);
    expect(failed.lastError, contains('HTTP 503'));
    expect(failed.lastError, contains('Gave up after 3 attempts'));

    await worker.refreshDrafts();
    expect(worker.deadLetterDrafts.map((d) => d.idempotencyKey), [
      draft.idempotencyKey,
    ]);
  });

  test(
    'dead-lettered network failures do not claim they will be retried',
    () async {
      final store = await openStore();
      final connectivity = makeConnectivity();
      final api = FakeReservationApi(
        outcomes: const [SocketException('offline')],
      );
      final worker = makeWorker(
        store: store,
        api: api,
        connectivity: connectivity.stream,
        maxAttempts: 1,
      );
      final draft = await worker.enqueueReservation(const {
        'venueId': 'venue-10',
      });
      connectivity.add(true);

      final failed = await waitForStatus(
        store,
        draft.idempotencyKey,
        BookingDraftStatus.failed,
      );

      expect(failed.lastError, isNot(contains('will be retried')));
      expect(failed.lastError, contains('Gave up after 1 attempt.'));
    },
  );

  group('retryDelayFor', () {
    BookingSyncWorker delayWorker({
      required double randomValue,
      Duration base = const Duration(seconds: 1),
      Duration cap = const Duration(seconds: 30),
    }) {
      final connectivity = makeConnectivity();
      final worker = BookingSyncWorker(
        store: _UnusedDraftStore(),
        api: FakeReservationApi(),
        connectivityChanges: connectivity.stream,
        retryBaseDelay: base,
        maxRetryDelay: cap,
        random: _FixedRandom(randomValue),
        workerId: 'delay-worker',
      );
      workers.add(worker);
      return worker;
    }

    test('grows exponentially up to maxRetryDelay', () {
      // nextDouble() just under 1 gives the top of each jitter window.
      final worker = delayWorker(randomValue: 0.999999);

      expect(worker.retryDelayFor(1), const Duration(milliseconds: 999));
      expect(worker.retryDelayFor(2), const Duration(milliseconds: 1999));
      expect(worker.retryDelayFor(3), const Duration(milliseconds: 3999));
      expect(worker.retryDelayFor(5), const Duration(milliseconds: 15999));
      // 2^5 s = 32 s is capped at 30 s.
      expect(worker.retryDelayFor(6), const Duration(milliseconds: 29999));
      expect(worker.retryDelayFor(30), const Duration(milliseconds: 29999));
    });

    test('keeps at least half of the backoff when jitter is zero', () {
      final worker = delayWorker(randomValue: 0);

      expect(worker.retryDelayFor(1), const Duration(milliseconds: 500));
      expect(worker.retryDelayFor(3), const Duration(milliseconds: 2000));
      expect(worker.retryDelayFor(10), const Duration(seconds: 15));
    });

    test('spreads delays across the jitter window', () {
      final low = delayWorker(randomValue: 0.1).retryDelayFor(4);
      final high = delayWorker(randomValue: 0.9).retryDelayFor(4);

      // attempt 4 -> 8 s backoff -> window [4 s, 8 s).
      expect(low, const Duration(milliseconds: 4400));
      expect(high, const Duration(milliseconds: 7600));
      expect(low, lessThan(high));
    });

    test('never exceeds maxRetryDelay for very large attempt numbers', () {
      final worker = delayWorker(
        randomValue: 0.999999,
        base: const Duration(milliseconds: 250),
        cap: const Duration(minutes: 5),
      );

      for (var attempt = 1; attempt <= 64; attempt++) {
        expect(
          worker.retryDelayFor(attempt),
          lessThanOrEqualTo(const Duration(minutes: 5)),
        );
      }
    });

    test('waits at least 1 ms when the backoff is positive', () {
      final low = delayWorker(
        randomValue: 0,
        base: const Duration(milliseconds: 1),
      );
      final high = delayWorker(
        randomValue: 0.999999,
        base: const Duration(milliseconds: 1),
      );

      expect(low.retryDelayFor(1), const Duration(milliseconds: 1));
      expect(high.retryDelayFor(1), const Duration(milliseconds: 1));
    });

    test('keeps a zero delay when the base delay is zero', () {
      final worker = delayWorker(randomValue: 0.5, base: Duration.zero);

      expect(worker.retryDelayFor(1), Duration.zero);
      expect(worker.retryDelayFor(5), Duration.zero);
    });

    test('rejects invalid retry configuration', () {
      final connectivity = makeConnectivity();
      BookingSyncWorker build({
        int maxAttempts = 5,
        Duration base = const Duration(seconds: 1),
        Duration cap = const Duration(minutes: 5),
      }) => BookingSyncWorker(
        store: _UnusedDraftStore(),
        api: FakeReservationApi(),
        connectivityChanges: connectivity.stream,
        maxAttempts: maxAttempts,
        retryBaseDelay: base,
        maxRetryDelay: cap,
      );

      expect(() => build(maxAttempts: 0), throwsArgumentError);
      expect(
        () => build(base: const Duration(milliseconds: -1)),
        throwsArgumentError,
      );
      expect(
        () => build(
          base: const Duration(seconds: 10),
          cap: const Duration(seconds: 5),
        ),
        throwsArgumentError,
      );
      // Retry times are stored in whole milliseconds.
      expect(
        () => build(base: const Duration(microseconds: 500)),
        throwsArgumentError,
      );
      expect(
        () => build(
          base: Duration.zero,
          cap: const Duration(microseconds: 500),
        ),
        throwsArgumentError,
      );
      expect(
        build(
          base: const Duration(milliseconds: 1),
          cap: const Duration(milliseconds: 1),
        ).retryDelayFor(1),
        const Duration(milliseconds: 1),
      );
    });
  });

  test('sends the persisted idempotency key in the API request header',
      () async {
    final mockClient = MockClient((request) async {
      expect(request.headers['Idempotency-Key'], 'persisted-key');
      return http.Response('{}', 201);
    });
    final api = HttpBookingReservationApi(
      baseUri: Uri.parse('https://worksphere.app'),
      client: mockClient,
    );

    await api.createReservation(
      payload: const {'venueId': 'venue-8'},
      idempotencyKey: 'persisted-key',
    );
  });
}

class FakeReservationApi implements BookingReservationApi {
  FakeReservationApi({
    List<Object?> outcomes = const [],
    this.simulateIdempotentRemoteCreation = false,
    this.blockRequest = false,
  }) : outcomes = List<Object?>.of(outcomes);

  final List<Object?> outcomes;
  final bool simulateIdempotentRemoteCreation;
  final bool blockRequest;
  final List<String> keys = [];
  final Set<String> _processedKeys = {};
  final Completer<void> requestStarted = Completer<void>();
  final Completer<void> finishRequest = Completer<void>();
  int remoteCreationCount = 0;

  @override
  Future<void> createReservation({
    required Map<String, dynamic> payload,
    required String idempotencyKey,
  }) async {
    keys.add(idempotencyKey);
    if (simulateIdempotentRemoteCreation &&
        _processedKeys.add(idempotencyKey)) {
      remoteCreationCount++;
    }
    if (blockRequest) {
      if (!requestStarted.isCompleted) {
        requestStarted.complete();
      }
      await finishRequest.future;
    }
    if (outcomes.isNotEmpty) {
      final outcome = outcomes.removeAt(0);
      if (outcome != null) {
        throw outcome;
      }
    }
  }
}

class _FixedRandom implements Random {
  _FixedRandom(this.value);

  final double value;

  @override
  double nextDouble() => value;

  @override
  int nextInt(int max) => (value * max).floor();

  @override
  bool nextBool() => value >= 0.5;
}

/// Store for tests that only exercise retry delay maths and never sync.
class _UnusedDraftStore implements BookingDraftStore {
  @override
  dynamic noSuchMethod(Invocation invocation) =>
      throw UnimplementedError('${invocation.memberName} is not used here.');
}
