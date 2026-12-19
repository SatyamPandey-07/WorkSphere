import 'package:flutter/services.dart';
import 'package:local_auth/error_codes.dart' as auth_error;
import 'package:local_auth/local_auth.dart';

abstract interface class BiometricAuthenticator {
  Future<bool> canCheckBiometrics();
  Future<bool> isDeviceSupported();
  Future<List<BiometricType>> getAvailableBiometrics();
  Future<bool> authenticate();
}

class LocalBiometricAuthenticator implements BiometricAuthenticator {
  LocalBiometricAuthenticator({LocalAuthentication? auth})
      : _auth = auth ?? LocalAuthentication();

  final LocalAuthentication _auth;

  @override
  Future<bool> canCheckBiometrics() => _auth.canCheckBiometrics;

  @override
  Future<bool> isDeviceSupported() => _auth.isDeviceSupported();

  @override
  Future<List<BiometricType>> getAvailableBiometrics() =>
      _auth.getAvailableBiometrics();

  @override
  Future<bool> authenticate() async {
    try {
      return await _auth.authenticate(
        localizedReason: 'Verify your identity to continue.',
        options: const AuthenticationOptions(
          biometricOnly: true,
          useErrorDialogs: true,
          stickyAuth: true,
        ),
      );
    } on PlatformException catch (error) {
      if (error.code == auth_error.permanentlyLockedOut) {
        throw const BiometricPermanentlyLockedOutException();
      }
      rethrow;
    }
  }
}

class BiometricPermanentlyLockedOutException implements Exception {
  const BiometricPermanentlyLockedOutException();
}

class BiometricUnlockException implements Exception {
  const BiometricUnlockException(this.message);

  final String message;

  @override
  String toString() => 'BiometricUnlockException: $message';
}

class BiometricUnlockGuard {
  BiometricUnlockGuard({
    BiometricAuthenticator? authenticator,
    Future<void> Function()? onPermanentLockout,
  })  : _authenticator = authenticator ?? LocalBiometricAuthenticator(),
        _onPermanentLockout = onPermanentLockout;

  final BiometricAuthenticator _authenticator;
  final Future<void> Function()? _onPermanentLockout;
  Future<bool>? _inFlight;

  Future<bool> unlock() {
    final current = _inFlight;
    if (current != null) return current;
    final operation = _authenticate();
    _inFlight = operation;
    return operation.whenComplete(() {
      if (identical(_inFlight, operation)) _inFlight = null;
    });
  }

  Future<void> requireUnlock() async {
    if (!await unlock()) {
      throw const BiometricUnlockException('Biometric authentication was not completed.');
    }
  }

  Future<bool> _authenticate() async {
    try {
      final available = await _authenticator.canCheckBiometrics();
      final supported = await _authenticator.isDeviceSupported();
      final enrolled = await _authenticator.getAvailableBiometrics();
      if (!available || !supported || enrolled.isEmpty) return false;
      return await _authenticator.authenticate();
    } on BiometricPermanentlyLockedOutException {
      await _onPermanentLockout?.call();
      return false;
    } catch (_) {
      return false;
    }
  }
}
