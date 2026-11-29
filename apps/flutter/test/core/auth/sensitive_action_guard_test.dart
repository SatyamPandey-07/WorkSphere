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
  Future<bool> authenticate() async => false;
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
}
