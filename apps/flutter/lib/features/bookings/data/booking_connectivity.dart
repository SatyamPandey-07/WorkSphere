import 'dart:async';
 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217

 feat/flutter-booking-offline-notice-11217

 fixflutter-router-deep-link-hardening

 feat/flutter-pending-draft-badge

/// Contract for observing network connectivity during booking reservation flows.
abstract class BookingConnectivity {
  /// Current connectivity snapshot (`true` when online, `false` when offline).
  bool get isOnline;

  /// Emits connectivity updates whenever online/offline state changes.
  Stream<bool> get onStatusChanged;

  /// Releases any underlying stream resources.
  void dispose() {}
}

/// Simple controllable implementation useful for defaults and widget tests.
class StaticBookingConnectivity extends BookingConnectivity {
  StaticBookingConnectivity({bool initialOnline = true})
      : _isOnline = initialOnline,
        _controller = StreamController<bool>.broadcast();

  bool _isOnline;
  final StreamController<bool> _controller;

  @override
  bool get isOnline => _isOnline;

  @override
  Stream<bool> get onStatusChanged => _controller.stream;

  void setOnline(bool online) {
    if (_isOnline == online) return;
    _isOnline = online;
    _controller.add(online);
  }

  @override
  void dispose() {
    _controller.close();
  }

 fix/flutter-router-deep-link-hardening
 main

/// Contract for observing network connectivity during booking reservation flows.
abstract class BookingConnectivity {
  /// Current connectivity snapshot (`true` when online, `false` when offline).
  bool get isOnline;

  /// Emits connectivity updates whenever online/offline state changes.
  Stream<bool> get onStatusChanged;

  /// Releases any underlying stream resources.
  void dispose() {}
}

/// Simple controllable implementation useful for defaults and widget tests.
class StaticBookingConnectivity extends BookingConnectivity {
  StaticBookingConnectivity({bool initialOnline = true})
      : _isOnline = initialOnline,
        _controller = StreamController<bool>.broadcast();

  bool _isOnline;
  final StreamController<bool> _controller;

  @override
  bool get isOnline => _isOnline;

  @override
  Stream<bool> get onStatusChanged => _controller.stream;

  void setOnline(bool online) {
    if (_isOnline == online) return;
    _isOnline = online;
    _controller.add(online);
  }

  @override
  void dispose() {
    _controller.close();
  }


 fix/cors-vary-origin-11029
 main
/// Contract for observing network connectivity during booking reservation flows.
abstract class BookingConnectivity {
  /// Current connectivity snapshot (`true` when online, `false` when offline).
  bool get isOnline;

  /// Emits connectivity updates whenever online/offline state changes.
  Stream<bool> get onStatusChanged;

  /// Releases any underlying stream resources.
  void dispose() {}
}

/// Simple controllable implementation useful for defaults and widget tests.
class StaticBookingConnectivity extends BookingConnectivity {
  StaticBookingConnectivity({bool initialOnline = true})
      : _isOnline = initialOnline,
        _controller = StreamController<bool>.broadcast();

  bool _isOnline;
  final StreamController<bool> _controller;

  @override
  bool get isOnline => _isOnline;

  @override
  Stream<bool> get onStatusChanged => _controller.stream;

  void setOnline(bool online) {
    if (_isOnline == online) return;
    _isOnline = online;
    _controller.add(online);
  }

  @override
  void dispose() {
    _controller.close();
  }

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
 main
 feat/flutter-booking-offline-notice-11217

 main
 main
 main
}
