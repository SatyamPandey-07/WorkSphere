import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';

void main() {
  test('recognizes WiFi as online', () {
    expect(hasBookingNetwork(const [ConnectivityResult.wifi]), isTrue);
  });

  test('recognizes cellular as online', () {
    expect(hasBookingNetwork(const [ConnectivityResult.mobile]), isTrue);
  });

  test('does not treat offline or bluetooth as online', () {
    expect(hasBookingNetwork(const [ConnectivityResult.none]), isFalse);
    expect(hasBookingNetwork(const [ConnectivityResult.bluetooth]), isFalse);
  });
}
