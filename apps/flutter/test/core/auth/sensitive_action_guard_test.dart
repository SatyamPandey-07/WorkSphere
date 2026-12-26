import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:local_auth/local_auth.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/features/bookings/data/booking_reservation_api.dart';
import 'package:worksphere_app/features/solana_escrow/data/solana_escrow_service.dart';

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

  test('uses default reason when no localizedReason is provided', () async {
    final recorder = _RecordingAuthenticator();
    final guard = BiometricUnlockGuard(authenticator: recorder);

    await guard.requireUnlock();

    // null is passed through to LocalBiometricAuthenticator which applies
    // its own default; at the guard level the value is simply null.
    expect(recorder.capturedReason, isNull);
  });
}
