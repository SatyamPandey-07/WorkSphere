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
  Future<bool> authenticate() async => true;
}
