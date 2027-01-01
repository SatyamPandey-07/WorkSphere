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

/// Wires the offline booking sync pieces together: the SQLite draft store, the
/// HTTP client, a [BookingSyncWorker], and the periodic background task.
///
/// Create it with [open] and release it with [dispose]. The app opens one in
/// `main()`, and the background task opens its own short-lived one, see
/// [bookingBackgroundDispatcher].
class BookingSyncRuntime {
  BookingSyncRuntime._({
    required this.store,
    required this.httpClient,
    required this.worker,
  });

  /// The SQLite store that holds the queued drafts.
  final SqliteBookingDraftStore store;

  /// The client used for reservation requests. Closed by [dispose].
  final http.Client httpClient;

  /// The worker that sends queued drafts.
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

  /// Opens the draft store, creates the worker, and registers the periodic
  /// background sync.
  ///
  /// * [baseUri] is the API origin. Reservations are posted to
  ///   `/api/bookings` on it, and it is passed to the background task.
  /// * [unlockGuard] and [sessionManager] are used for biometric unlock and the
  ///   access token on each request.
  /// * [deferWithoutBiometricUnlock] makes requests throw
  ///   [BookingSyncDeferredException] when there is no [unlockGuard], so the
  ///   draft stays queued for the foreground app.
  /// * [scheduleBackgroundSync] registers the periodic task through
  ///   [backgroundScheduler] (default [WorkmanagerBookingScheduler]). If
  ///   initializing or registering fails, the store, client and worker are
  ///   closed and the error is rethrown, so [open] fails too.
  /// * [connectivity] and [connectivityChanges] replace the connectivity source.
  /// * [databasePath], [databaseFactory] and [httpClient] replace the database
  ///   location, the sqflite factory and the HTTP client.
  ///
  /// ## Testing locally
  ///
  /// Pass `scheduleBackgroundSync: false` to skip the platform scheduler, or
  /// pass a fake [BookingBackgroundTaskScheduler] as [backgroundScheduler] to
  /// check what would be registered (see `_RecordingScheduler` in
  /// `test/features/bookings/booking_sync_runtime_test.dart`). Use
  /// `databaseFactory: databaseFactoryFfi` with a temporary [databasePath] and a
  /// fixed `connectivityChanges` stream such as `Stream<bool>.value(true)`, then
  /// run `flutter test test/features/bookings/` from `apps/flutter`.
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

  /// Disposes the worker, closes the HTTP client and the store.
  ///
  /// Safe to call more than once. After it, [syncPendingDrafts] does nothing.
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

/// Registers the periodic background task that syncs queued bookings.
///
/// Implemented by [WorkmanagerBookingScheduler] in the app and by a fake in
/// tests, so tests never touch the platform scheduler.
abstract interface class BookingBackgroundTaskScheduler {
  /// Prepares the scheduler and gives it the top-level [dispatcher] that the
  /// platform calls when the task fires.
  Future<void> initialize(void Function() dispatcher);

  /// Registers the periodic sync for the API at [baseUri].
  Future<void> registerPeriodicSync(Uri baseUri);
}

/// Registers the booking sync with the `workmanager` plugin.
///
/// The task is registered as:
///
/// * name and unique name [taskName];
/// * a requested period of 15 minutes, which is also the Android minimum. The
///   operating system decides the actual run times, so runs can be later than
///   that and are not guaranteed on iOS;
/// * a connected-network constraint (`NetworkType.connected`);
/// * [ExistingPeriodicWorkPolicy.update], so registering again on each app
///   start updates the existing task and does not add a second one;
/// * input data `{'baseUri': <baseUri>}`, which the dispatcher reads.
///
/// Platform limits for Android and iOS are described in
/// `docs/FLUTTER_OFFLINE_BOOKING_SYNC.md`.
class WorkmanagerBookingScheduler implements BookingBackgroundTaskScheduler {
  /// Name of the periodic task, also used to recognize it in the dispatcher.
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

/// Entry point the platform calls when the periodic booking sync task fires.
///
/// It must stay a top-level function marked `vm:entry-point`, because it runs
/// in a background isolate without the app's widgets or state.
///
/// For a task named [WorkmanagerBookingScheduler.taskName] it:
///
/// 1. reads `baseUri` from the task input and returns `false` if it is missing
///    or has no host;
/// 2. opens a separate [BookingSyncRuntime] with a connectivity stream that
///    reports online, `scheduleBackgroundSync: false` (so it does not register
///    the task again), and `deferWithoutBiometricUnlock: true`;
/// 3. runs [BookingSyncRuntime.syncPendingDrafts] with `assumeOnline: true`;
/// 4. disposes the runtime and returns `true`, or returns `false` if opening
///    or syncing threw.
///
/// Tasks with any other name are ignored and reported as successful.
///
/// Because this runtime is opened without an unlock guard and with
/// `deferWithoutBiometricUnlock: true`, each reservation request throws
/// [BookingSyncDeferredException]. The worker then releases the claimed draft
/// back to `pending` without counting an attempt and stops the run, so queued
/// drafts are sent by the foreground app.
///
/// The unit tests only check that this function is handed to the scheduler
/// (with a fake [BookingBackgroundTaskScheduler]); they do not run it, because
/// it needs the `workmanager` plugin. To see it run, follow the device steps in
/// `docs/FLUTTER_OFFLINE_BOOKING_SYNC.md`.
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
