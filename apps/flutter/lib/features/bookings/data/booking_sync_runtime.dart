import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:http/http.dart' as http;
import 'package:sqflite/sqflite.dart' as sqflite;
import 'package:workmanager/workmanager.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/core/auth/session_manager.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';
import 'package:worksphere_app/features/bookings/data/booking_draft_store.dart';
import 'package:worksphere_app/features/bookings/data/booking_reservation_api.dart';
import 'package:worksphere_app/features/bookings/data/booking_sync_worker.dart';

class BookingSyncRuntime {
  BookingSyncRuntime._({
    required this.store,
    required this.httpClient,
    required this.worker,
  });

  final SqliteBookingDraftStore store;
  final http.Client httpClient;
  final BookingSyncWorker worker;
  bool _disposed = false;
  Future<void>? _syncInFlight;

  /// Coalesces manual and scheduled sync requests while one drain is active.
  Future<void> syncPendingDrafts({bool assumeOnline = false}) {
    if (_disposed) return Future<void>.value();

    final active = _syncInFlight;
    if (active != null) return active;

    late final Future<void> operation;
    operation = worker.syncNow(assumeOnline: assumeOnline).whenComplete(() {
      if (identical(_syncInFlight, operation)) {
        _syncInFlight = null;
      }
    });
    _syncInFlight = operation;
    return operation;
  }

  static Future<BookingSyncRuntime> open({
    required Uri baseUri,
    Connectivity? connectivity,
    BiometricUnlockGuard? unlockGuard,
    SecureSessionManager? sessionManager,
    BookingBackgroundTaskScheduler? backgroundScheduler,
    Stream<bool>? connectivityChanges,
    String? databasePath,
    sqflite.DatabaseFactory? databaseFactory,
    http.Client? httpClient,
    bool scheduleBackgroundSync = true,
    bool deferWithoutBiometricUnlock = false,
  }) async {
    final store = await SqliteBookingDraftStore.open(
      databasePath: databasePath,
      databaseFactory: databaseFactory,
    );
    final client = httpClient ?? http.Client();
    final connectivityClient = connectivity ?? Connectivity();
    final worker = BookingSyncWorker(
      store: store,
      api: HttpBookingReservationApi(
        baseUri: baseUri,
        client: client,
        unlockGuard: unlockGuard,
        sessionManager: sessionManager,
        deferWithoutBiometricUnlock: deferWithoutBiometricUnlock,
      ),
      connectivityChanges:
          connectivityChanges ?? bookingConnectivityChanges(connectivityClient),
    );
    final runtime = BookingSyncRuntime._(
      store: store,
      httpClient: client,
      worker: worker,
    );
    if (scheduleBackgroundSync) {
      final scheduler = backgroundScheduler ?? WorkmanagerBookingScheduler();
      try {
        await scheduler.initialize(bookingBackgroundDispatcher);
        await scheduler.registerPeriodicSync(baseUri);
      } catch (_) {
        worker.dispose();
        client.close();
        await store.close();
        rethrow;
      }
    }
    return runtime;
  }

  Future<void> dispose() async {
    if (_disposed) {
      return;
    }
    _disposed = true;
    worker.dispose();
    httpClient.close();
    await store.close();
  }
}

abstract interface class BookingBackgroundTaskScheduler {
  Future<void> initialize(void Function() dispatcher);
  Future<void> registerPeriodicSync(Uri baseUri);
}

class WorkmanagerBookingScheduler implements BookingBackgroundTaskScheduler {
  static const taskName = 'worksphere.booking.sync';

  @override
  Future<void> initialize(void Function() dispatcher) =>
      Workmanager().initialize(dispatcher);

  @override
  Future<void> registerPeriodicSync(Uri baseUri) =>
      Workmanager().registerPeriodicTask(
        taskName,
        taskName,
        frequency: const Duration(minutes: 15),
        constraints: Constraints(networkType: NetworkType.connected),
        existingWorkPolicy: ExistingPeriodicWorkPolicy.update,
        inputData: <String, dynamic>{'baseUri': baseUri.toString()},
      );
}

@pragma('vm:entry-point')
void bookingBackgroundDispatcher() {
  Workmanager().executeTask((taskName, inputData) async {
    if (taskName != WorkmanagerBookingScheduler.taskName) return true;
    final baseUri = Uri.tryParse(inputData?['baseUri'] as String? ?? '');
    if (baseUri == null || !baseUri.hasAuthority) return false;

    BookingSyncRuntime? runtime;
    try {
      runtime = await BookingSyncRuntime.open(
        baseUri: baseUri,
        connectivityChanges: Stream<bool>.value(true),
        scheduleBackgroundSync: false,
        deferWithoutBiometricUnlock: true,
      );
      await runtime.syncPendingDrafts(assumeOnline: true);
      return true;
    } catch (_) {
      return false;
    } finally {
      await runtime?.dispose();
    }
  });
}
