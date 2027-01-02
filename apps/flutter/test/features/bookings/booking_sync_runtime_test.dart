import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:local_auth/local_auth.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as path;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/features/bookings/data/booking_sync_runtime.dart';
import 'package:worksphere_app/features/bookings/domain/booking_draft.dart';

void main() {
  late Directory temporaryDirectory;

  setUpAll(sqfliteFfiInit);

  setUp(() async {
    temporaryDirectory = await Directory.systemTemp.createTemp(
      'booking-sync-runtime-',
    );
  });

  tearDown(() async {
    await temporaryDirectory.delete(recursive: true);
  });

  test('registers one periodic network-constrained sync task', () async {
    final scheduler = _RecordingScheduler();
    final runtime = await BookingSyncRuntime.open(
      baseUri: Uri.parse('https://worksphere.app'),
      backgroundScheduler: scheduler,
      connectivityChanges: const Stream<bool>.empty(),
      databasePath: path.join(temporaryDirectory.path, 'bookings.db'),
      databaseFactory: databaseFactoryFfi,
    );

    expect(scheduler.initialized, isTrue);
    expect(scheduler.registeredUri, Uri.parse('https://worksphere.app'));
    expect(scheduler.dispatcher, isNotNull);
    await runtime.dispose();
  });

  test('coalesces overlapping runtime sync requests', () async {
    final requestStarted = Completer<void>();
    final response = Completer<http.Response>();
    var requests = 0;
    final runtime = await BookingSyncRuntime.open(
      baseUri: Uri.parse('https://worksphere.app'),
      connectivityChanges: const Stream<bool>.empty(),
      databasePath: path.join(temporaryDirectory.path, 'concurrent.db'),
      databaseFactory: databaseFactoryFfi,
      httpClient: MockClient((_) {
        requests++;
        requestStarted.complete();
        return response.future;
      }),
      scheduleBackgroundSync: false,
    );
    await runtime.store.enqueue(
      const {'venueId': 'venue-1'},
      idempotencyKey: 'concurrent-booking-key',
    );

    final firstSync = runtime.syncPendingDrafts(assumeOnline: true);
    await requestStarted.future;
    final overlappingSync = runtime.syncPendingDrafts();

    expect(identical(firstSync, overlappingSync), isTrue);
    expect(requests, 1);

    response.complete(http.Response('{}', 201));
    await Future.wait([firstSync, overlappingSync]);

    final saved = (await runtime.store.listDrafts()).single;
    expect(saved.status, BookingDraftStatus.completed);
    expect(requests, 1);
    await runtime.dispose();
  });

  test(
    'defers background uploads and preserves their idempotency keys',
    () async {
      var requests = 0;
      final client = MockClient((request) async {
        requests++;
        return http.Response('{}', 201);
      });
      final runtime = await BookingSyncRuntime.open(
        baseUri: Uri.parse('https://worksphere.app'),
        connectivityChanges: const Stream<bool>.empty(),
        databasePath: path.join(temporaryDirectory.path, 'bookings.db'),
        databaseFactory: databaseFactoryFfi,
        httpClient: client,
        scheduleBackgroundSync: false,
        deferWithoutBiometricUnlock: true,
      );
      final draft = await runtime.store.enqueue(const {
        'venueId': 'venue-1',
      }, idempotencyKey: 'persisted-background-key');

      await runtime.worker.syncNow(assumeOnline: true);

      final saved = (await runtime.store.listDrafts()).single;
      expect(requests, 0);
      expect(saved.status, BookingDraftStatus.pending);
      expect(saved.idempotencyKey, draft.idempotencyKey);
      expect(saved.attemptCount, 0);
      expect(saved.lastError, contains('foreground biometric unlock'));
      await runtime.dispose();

      final connectivity = StreamController<bool>.broadcast(sync: true);
      final requestKey = Completer<String?>();
      final foregroundRuntime = await BookingSyncRuntime.open(
        baseUri: Uri.parse('https://worksphere.app'),
        connectivityChanges: connectivity.stream,
        databasePath: path.join(temporaryDirectory.path, 'bookings.db'),
        databaseFactory: databaseFactoryFfi,
        httpClient: MockClient((request) async {
          requestKey.complete(request.headers['Idempotency-Key']);
          return http.Response('{}', 201);
        }),
        unlockGuard: BiometricUnlockGuard(
          authenticator: _UnlockedAuthenticator(),
        ),
        scheduleBackgroundSync: false,
      );
      connectivity.add(true);

      expect(await requestKey.future, draft.idempotencyKey);
      BookingDraft? completed;
      for (var attempt = 0; attempt < 100; attempt++) {
        final saved = (await foregroundRuntime.store.listDrafts()).single;
        if (saved.status == BookingDraftStatus.completed) {
          completed = saved;
          break;
        }
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      expect(completed, isNotNull);
      expect(completed!.idempotencyKey, draft.idempotencyKey);

      await foregroundRuntime.dispose();
      await connectivity.close();
    },
  );

  test('preserves draft and server details when replay returns HTTP 409',
      () async {
    var requests = 0;
    final client = MockClient((request) async {
      requests++;
      expect(request.headers['Idempotency-Key'], 'conflicting-draft-key');
      return http.Response(
        '{"error":"Booking already exists",'
        '"serverState":{"venueId":"venue-server",'
        '"startTime":"2025-05-01T10:00:00Z"},"conflictId":"conflict-7"}',
        409,
      );
    });
    final runtime = await BookingSyncRuntime.open(
      baseUri: Uri.parse('https://worksphere.app'),
      connectivityChanges: const Stream<bool>.empty(),
      databasePath: path.join(temporaryDirectory.path, 'conflicts.db'),
      databaseFactory: databaseFactoryFfi,
      httpClient: client,
      scheduleBackgroundSync: false,
    );
    const localPayload = <String, dynamic>{
      'venueId': 'venue-local',
      'startTime': '2025-05-01T11:00:00Z',
      'note': 'Keep my original request',
    };
    await runtime.store.enqueue(
      localPayload,
      idempotencyKey: 'conflicting-draft-key',
    );

    await runtime.worker.syncNow(assumeOnline: true);

    var saved = (await runtime.store.listDrafts()).single;
    expect(saved.status, BookingDraftStatus.conflict);
    expect(saved.payload, localPayload);
    expect(saved.idempotencyKey, 'conflicting-draft-key');
    expect(saved.attemptCount, 1);
    expect(saved.lastError, contains('HTTP 409'));
    expect(saved.conflictMetadata, {
      'error': 'Booking already exists',
      'serverState': {
        'venueId': 'venue-server',
        'startTime': '2025-05-01T10:00:00Z',
      },
      'conflictId': 'conflict-7',
    });

    await runtime.worker.syncNow();
    saved = (await runtime.store.listDrafts()).single;
    expect(requests, 1);
    expect(saved.status, BookingDraftStatus.conflict);
    expect(saved.payload, localPayload);
    await runtime.dispose();
  });
}

class _RecordingScheduler implements BookingBackgroundTaskScheduler {
  bool initialized = false;
  void Function()? dispatcher;
  Uri? registeredUri;

  @override
  Future<void> initialize(void Function() callback) async {
    initialized = true;
    dispatcher = callback;
  }

  @override
  Future<void> registerPeriodicSync(Uri baseUri) async {
    registeredUri = baseUri;
  }
}

class _UnlockedAuthenticator implements BiometricAuthenticator {
  @override
  Future<bool> canCheckBiometrics() async => true;

  @override
  Future<List<BiometricType>> getAvailableBiometrics() async => const [
    BiometricType.strong,
  ];

  @override
  Future<bool> isDeviceSupported() async => true;

  @override
  Future<bool> authenticate({String? localizedReason}) async => true;
}
