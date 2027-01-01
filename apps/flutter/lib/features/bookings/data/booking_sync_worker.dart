import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:worksphere_app/features/bookings/data/booking_draft_store.dart';
import 'package:worksphere_app/features/bookings/data/booking_reservation_api.dart';
import 'package:worksphere_app/features/bookings/domain/booking_draft.dart';

class BookingSyncWorker extends ChangeNotifier {
  BookingSyncWorker({
    required BookingDraftStore store,
    required BookingReservationApi api,
    required Stream<bool> connectivityChanges,
    this.maxAttempts = 5,
    this.leaseDuration = const Duration(minutes: 2),
    this.retryBaseDelay = const Duration(seconds: 1),
    this.connectivityDebounce = const Duration(milliseconds: 250),
    this.maxRetryDelay = const Duration(minutes: 5),
    String? workerId,
    Random? random,
  }) : _store = store,
       _api = api,
       _random = random ?? Random(),
       _workerId = workerId ?? _newWorkerId() {
    // Checked at runtime (not with assert) so release builds reject bad
    // retry settings too.
    if (maxAttempts < 1) {
      throw ArgumentError.value(
        maxAttempts,
        'maxAttempts',
        'must be at least 1',
      );
    }
    if (retryBaseDelay.isNegative) {
      throw ArgumentError.value(
        retryBaseDelay,
        'retryBaseDelay',
        'must not be negative',
      );
    }
    // Retry times are stored in whole milliseconds, so a positive delay below
    // 1 ms would silently become an immediate retry.
    for (final (value, name) in [
      (retryBaseDelay, 'retryBaseDelay'),
      (maxRetryDelay, 'maxRetryDelay'),
    ]) {
      if (value > Duration.zero && value < const Duration(milliseconds: 1)) {
        throw ArgumentError.value(
          value,
          name,
          'must be zero or at least 1 millisecond',
        );
      }
    }
    if (maxRetryDelay < retryBaseDelay) {
      throw ArgumentError.value(
        maxRetryDelay,
        'maxRetryDelay',
        'must be at least retryBaseDelay',
      );
    }
    _connectivitySubscription = connectivityChanges.listen(
      (online) {
        if (_disposed) {
          return;
        }
        final wasOnline = _isOnline;
        final connectivityGeneration = ++_connectivityGeneration;
        _isOnline = online;
        if (!online) {
          _connectivityDebounceTimer?.cancel();
          _connectivityDebounceTimer = null;
        }
        _connectivityError = null;
        notifyListeners();
        unawaited(
          _handleConnectivityChange(
            online,
            wasOnline: wasOnline,
            connectivityGeneration: connectivityGeneration,
          ),
        );
      },
      onError: (Object error, StackTrace stackTrace) {
        if (!_disposed) {
          _connectivityError = 'Connectivity status is unavailable.';
          notifyListeners();
        }
      },
    );
  }

  final BookingDraftStore _store;
  final BookingReservationApi _api;
  final String _workerId;
  final int maxAttempts;
  final Duration leaseDuration;
  final Duration retryBaseDelay;
  final Duration connectivityDebounce;

  /// Upper bound for a single retry delay, before jitter is applied.
  final Duration maxRetryDelay;

  final Random _random;

  StreamSubscription<bool>? _connectivitySubscription;
  Timer? _retryTimer;
  Timer? _connectivityDebounceTimer;
  Future<void>? _activeSync;
  List<BookingDraft> _drafts = const [];
  bool _isOnline = false;
  bool _isSyncing = false;
  bool _disposed = false;
  int _connectivityGeneration = 0;
  String? _connectivityError;

  List<BookingDraft> get drafts => List.unmodifiable(_drafts);

  /// Drafts that will not be retried again: they hit a permanent API error or
  /// used up [maxAttempts]. They stay in the store for the user to review.
  List<BookingDraft> get deadLetterDrafts => List.unmodifiable(
    _drafts.where((draft) => draft.status == BookingDraftStatus.failed),
  );
  bool get isOnline => _isOnline;
  bool get isSyncing => _isSyncing;
  String? get connectivityError => _connectivityError;

  Future<BookingDraft> enqueueReservation(Map<String, dynamic> payload) async {
    if (_disposed) {
      throw StateError('Cannot enqueue a reservation after disposal.');
    }
    final draft = await _store.enqueue(payload);
    await refreshDrafts();
    if (_isOnline) {
      _runInBackground();
    }
    return draft;
  }

  Future<void> refreshDrafts() async {
    if (_disposed) {
      return;
    }
    _drafts = await _store.listDrafts();
    _notifyIfAlive();
  }

  Future<void> syncNow({bool assumeOnline = false}) {
    if (assumeOnline) {
      _isOnline = true;
    }
    if (_disposed || !_isOnline) {
      return Future<void>.value();
    }
    final active = _activeSync;
    if (active != null) {
      return active;
    }

    final operation = _drainQueue();
    _activeSync = operation;
    return operation.whenComplete(() {
      if (identical(_activeSync, operation)) {
        _activeSync = null;
      }
    });
  }

  Future<void> _drainQueue() async {
    _isSyncing = true;
    _notifyIfAlive();
    try {
      await refreshDrafts();
      while (!_disposed && _isOnline) {
        final draft = await _store.claimNext(
          workerId: _workerId,
          now: DateTime.now(),
          leaseDuration: leaseDuration,
        );
        if (draft == null) {
          break;
        }
        await refreshDrafts();

        try {
          await _api.createReservation(
            payload: draft.payload,
            idempotencyKey: draft.idempotencyKey,
          );
          await _store.markCompleted(
            idempotencyKey: draft.idempotencyKey,
            workerId: _workerId,
            now: DateTime.now(),
          );
        } on BookingSyncDeferredException {
          await _store.releaseForForeground(
            idempotencyKey: draft.idempotencyKey,
            workerId: _workerId,
            now: DateTime.now(),
          );
          await refreshDrafts();
          break;
        } catch (error) {
          if (error is BookingReservationApiException &&
              error.statusCode == 409) {
            await _store.markConflict(
              idempotencyKey: draft.idempotencyKey,
              workerId: _workerId,
              now: DateTime.now(),
              error: _publicError(error),
              serverDetails: error.serverDetails,
            );
            await refreshDrafts();
            continue;
          }

          final attempt = draft.attemptCount + 1;
          final isTransient =
              error is! BookingReservationApiException || error.isTransient;
          if (isTransient && attempt < maxAttempts) {
            final delay = retryDelayFor(attempt);
            final retryNow = DateTime.now();
            await _store.scheduleRetry(
              idempotencyKey: draft.idempotencyKey,
              workerId: _workerId,
              now: retryNow,
              retryAt: retryNow.add(delay),
              error: _publicError(error),
            );
            await refreshDrafts();
            continue;
          }
          await _store.markFailed(
            idempotencyKey: draft.idempotencyKey,
            workerId: _workerId,
            now: DateTime.now(),
            error: isTransient
                ? _exhaustedError(error, attempt)
                : _publicError(error),
          );
        }
        await refreshDrafts();
      }
    } finally {
      _isSyncing = false;
      _notifyIfAlive();
      unawaited(_scheduleNextWakeup());
    }
  }

  Future<void> _scheduleNextWakeup() async {
    if (_disposed || !_isOnline) {
      return;
    }
    _retryTimer?.cancel();
    final DateTime? nextWakeAt;
    try {
      nextWakeAt = await _store.nextWakeAt();
    } catch (_) {
      if (!_disposed) {
        _connectivityError = 'Unable to schedule a saved reservation retry.';
        notifyListeners();
      }
      return;
    }
    if (_disposed || !_isOnline || nextWakeAt == null) {
      return;
    }
    final delay = nextWakeAt.difference(DateTime.now());
    _retryTimer = Timer(
      delay.isNegative ? Duration.zero : delay + const Duration(milliseconds: 20),
      _runInBackground,
    );
  }

  Future<void> _handleConnectivityChange(
    bool online, {
    required bool wasOnline,
    required int connectivityGeneration,
  }) async {
    try {
      await refreshDrafts();
      if (online &&
          !wasOnline &&
          !_disposed &&
          connectivityGeneration == _connectivityGeneration &&
          _isOnline) {
        _connectivityDebounceTimer?.cancel();
        _connectivityDebounceTimer = Timer(connectivityDebounce, () {
          if (!_disposed &&
              _isOnline &&
              connectivityGeneration == _connectivityGeneration) {
            _runInBackground();
          }
        });
      }
    } catch (_) {
      if (!_disposed) {
        _connectivityError = 'Unable to refresh saved reservation requests.';
        notifyListeners();
      }
    }
  }

  void _runInBackground() {
    unawaited(
      syncNow().catchError((Object error, StackTrace stackTrace) {
        if (!_disposed) {
          _connectivityError = 'Reservation sync is temporarily unavailable.';
          notifyListeners();
        }
      }),
    );
  }

  /// Delay before retry number [attempt] (1-based).
  ///
  /// Exponential backoff (`retryBaseDelay * 2^(attempt - 1)`) capped at
  /// [maxRetryDelay], with "equal jitter": half of the capped delay is kept and
  /// the other half is randomised. Jitter spreads out retries from devices that
  /// come back online at the same time, while the fixed half keeps a minimum
  /// gap between attempts.
  @visibleForTesting
  Duration retryDelayFor(int attempt) {
    final exponent = (attempt - 1).clamp(0, 30).toInt();
    final capMs = maxRetryDelay.inMilliseconds;
    final uncappedMs = retryBaseDelay.inMilliseconds * (1 << exponent);
    final backoffMs = min(uncappedMs, capMs);
    final halfMs = backoffMs ~/ 2;
    final jitterMs = (_random.nextDouble() * (backoffMs - halfMs)).floor();
    // A positive backoff always waits at least 1 ms, so a tiny base delay
    // never turns into an immediate retry.
    final delayMs = backoffMs > 0 ? max(halfMs + jitterMs, 1) : 0;
    return Duration(milliseconds: delayMs);
  }

  String _exhaustedError(Object error, int attempts) {
    final reason = error is BookingReservationApiException
        ? error.toString()
        : 'Network request failed.';
    final noun = attempts == 1 ? 'attempt' : 'attempts';
    return '$reason Gave up after $attempts $noun.';
  }

  String _publicError(Object error) {
    if (error is BookingReservationApiException) {
      return error.toString();
    }
    return 'Network request failed. The reservation will be retried.';
  }

  void _notifyIfAlive() {
    if (!_disposed) {
      notifyListeners();
    }
  }

  static String _newWorkerId() {
    final random = Random.secure();
    return List<String>.generate(
      16,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
  }

  @override
  void dispose() {
    _disposed = true;
    _retryTimer?.cancel();
    _retryTimer = null;
    _connectivityDebounceTimer?.cancel();
    _connectivityDebounceTimer = null;
    unawaited(_connectivitySubscription?.cancel());
    super.dispose();
  }
}
