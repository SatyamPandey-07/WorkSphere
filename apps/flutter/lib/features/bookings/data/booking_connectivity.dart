import 'package:connectivity_plus/connectivity_plus.dart';

Stream<bool> bookingConnectivityChanges(Connectivity connectivity) async* {
  yield hasBookingNetwork(await connectivity.checkConnectivity());
  await for (final results in connectivity.onConnectivityChanged) {
    yield hasBookingNetwork(results);
  }
}

bool hasBookingNetwork(List<ConnectivityResult> results) {
  return results.any(
    (result) =>
        result != ConnectivityResult.none &&
        result != ConnectivityResult.bluetooth,
  );
}
