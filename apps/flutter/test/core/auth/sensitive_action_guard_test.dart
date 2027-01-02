import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:local_auth/local_auth.dart';
import 'package:local_auth_platform_interface/local_auth_platform_interface.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/features/bookings/data/booking_reservation_api.dart';
import 'package:worksphere_app/features/solana_escrow/data/solana_escrow_service.dart';
import 'package:worksphere_app/features/solana_escrow/domain/escrow_models.dart';

class _UnavailableAuthenticator implements BiometricAuthenticator {
  @override
  Future<bool> canCheckBiometrics() async => false;

  @override
  Future<List<BiometricType>> getAvailableBiometrics() async => const [];

  @override
  Future<bool> isDeviceSupported() async => false;

  @override
  Future<bool> authenticate({String? localizedReason}) async => false;
}

/// Authenticator that records the last [localizedReason] it received and
/// always grants authentication so [requireUnlock] does not throw.
class _RecordingAuthenticator implements BiometricAuthenticator {
  String? capturedReason;

  @override
  Future<bool> canCheckBiometrics() async => true;

  @override
  Future<List<BiometricType>> getAvailableBiometrics() async =>
      [BiometricType.fingerprint];

  @override
  Future<bool> isDeviceSupported() async => true;

  @override
  Future<bool> authenticate({String? localizedReason}) async {
    capturedReason = localizedReason;
    return true;
  }
}

/// Authenticator whose [authenticate] calls resolve only when the test completes
/// them, so concurrent [BiometricUnlockGuard.unlock] calls can be inspected.
class _ControllableAuthenticator implements BiometricAuthenticator {
  final List<String?> reasons = [];
  final List<Completer<bool>> _pending = [];

  @override
  Future<bool> canCheckBiometrics() async => true;

  @override
  Future<List<BiometricType>> getAvailableBiometrics() async =>
      [BiometricType.fingerprint];

  @override
  Future<bool> isDeviceSupported() async => true;

  @override
  Future<bool> authenticate({String? localizedReason}) {
    reasons.add(localizedReason);
    final completer = Completer<bool>();
    _pending.add(completer);
    return completer.future;
  }

  /// Completes the most recently requested prompt with [value].
  void completeLatest(bool value) => _pending.last.complete(value);
}

/// Fake [LocalAuthPlatform] that records the OS prompt reason without a device.
class _FakeLocalAuthPlatform extends LocalAuthPlatform
    with MockPlatformInterfaceMixin {
  String? receivedReason;

  @override
  Future<bool> authenticate({
    required String localizedReason,
    required Iterable<AuthMessages> authMessages,
    AuthenticationOptions options = const AuthenticationOptions(),
  }) async {
    receivedReason = localizedReason;
    return true;
  }
}

void main() {
  test('blocks booking and wallet requests before HTTP access', () async {
    var requests = 0;
    final client = MockClient((request) async {
      requests++;
      return http.Response('{}', 200);
    });
    final guard = BiometricUnlockGuard(
      authenticator: _UnavailableAuthenticator(),
    );
    final booking = HttpBookingReservationApi(
      baseUri: Uri.parse('https://example.test'),
      client: client,
      unlockGuard: guard,
    );
    final wallet = SolanaEscrowService(
      baseUri: Uri.parse('https://example.test'),
      client: client,
      tokenProvider: () async => null,
      unlockGuard: guard,
    );

    expect(
      booking.createReservation(
        payload: const {'venueId': 'venue-1'},
        idempotencyKey: 'booking-1',
      ),
      throwsA(isA<BiometricUnlockException>()),
    );
    expect(
      wallet.requestUnsignedDeposit(
        bookingId: 'booking-1',
        payerWallet: 'wallet-1',
        amount: 1,
        currency: SolanaCurrency.sol,
      ),
      throwsA(isA<BiometricUnlockException>()),
    );
    expect(requests, 0);
  });

  test('forwards custom localizedReason to the authenticator', () async {
    final recorder = _RecordingAuthenticator();
    final guard = BiometricUnlockGuard(authenticator: recorder);

    await guard.requireUnlock(
      localizedReason: 'Confirm your booking to continue.',
    );

    expect(
      recorder.capturedReason,
      equals('Confirm your booking to continue.'),
    );
  });

  test('forwards a null reason when none is provided', () async {
    final recorder = _RecordingAuthenticator();
    final guard = BiometricUnlockGuard(authenticator: recorder);

    await guard.requireUnlock();

    // The guard forwards null; LocalBiometricAuthenticator supplies the default.
    expect(recorder.capturedReason, isNull);
  });

  group('LocalBiometricAuthenticator prompt label', () {
    late LocalAuthPlatform original;
    late _FakeLocalAuthPlatform platform;

    setUp(() {
      original = LocalAuthPlatform.instance;
      platform = _FakeLocalAuthPlatform();
      LocalAuthPlatform.instance = platform;
    });

    tearDown(() {
      LocalAuthPlatform.instance = original;
    });

    test('applies the default reason when none is provided', () async {
      await LocalBiometricAuthenticator().authenticate();

      expect(
        platform.receivedReason,
        equals('Verify your identity to continue.'),
      );
    });

    test('forwards a custom localizedReason to the OS prompt', () async {
      await LocalBiometricAuthenticator()
          .authenticate(localizedReason: 'Confirm your booking.');

      expect(platform.receivedReason, equals('Confirm your booking.'));
    });
  });

  group('BiometricUnlockGuard coalescing', () {
    test('coalesces concurrent calls sharing a reason', () async {
      final authenticator = _ControllableAuthenticator();
      final guard = BiometricUnlockGuard(authenticator: authenticator);

      final first = guard.unlock(localizedReason: 'Approve booking.');
      await Future<void>.delayed(Duration.zero);
      final second = guard.unlock(localizedReason: 'Approve booking.');
      await Future<void>.delayed(Duration.zero);

      expect(authenticator.reasons, equals(['Approve booking.']));

      authenticator.completeLatest(true);
      expect(await first, isTrue);
      expect(await second, isTrue);
    });

    test('reuses a successful prompt across reasons', () async {
      final authenticator = _ControllableAuthenticator();
      final guard = BiometricUnlockGuard(authenticator: authenticator);

      final first = guard.unlock(localizedReason: 'Approve booking.');
      await Future<void>.delayed(Duration.zero);
      final second = guard.unlock(localizedReason: 'Approve deposit.');
      await Future<void>.delayed(Duration.zero);

      authenticator.completeLatest(true);

      expect(await first, isTrue);
      expect(await second, isTrue);
      expect(authenticator.reasons, equals(['Approve booking.']));
    });

    test('re-prompts with its own reason after a failure', () async {
      final authenticator = _ControllableAuthenticator();
      final guard = BiometricUnlockGuard(authenticator: authenticator);

      final first = guard.unlock(localizedReason: 'Approve booking.');
      await Future<void>.delayed(Duration.zero);
      final second = guard.unlock(localizedReason: 'Approve deposit.');
      await Future<void>.delayed(Duration.zero);

      expect(authenticator.reasons, equals(['Approve booking.']));

      authenticator.completeLatest(false);
      await Future<void>.delayed(Duration.zero);

      expect(
        authenticator.reasons,
        equals(['Approve booking.', 'Approve deposit.']),
      );

      authenticator.completeLatest(true);
      expect(await first, isFalse);
      expect(await second, isTrue);
    });
  });
}
