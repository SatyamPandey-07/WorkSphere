import 'package:local_auth/local_auth.dart';

abstract interface class BiometricAuthenticator {
  Future<bool> canCheckBiometrics();
  Future<bool> isDeviceSupported();
  Future<List<BiometricType>> getAvailableBiometrics();
  Future<bool> authenticate({String? localizedReason});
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
  Future<bool> authenticate({String? localizedReason}) => _auth.authenticate(
        localizedReason:
            localizedReason ?? 'Verify your identity to continue.',
        options: const AuthenticationOptions(
          biometricOnly: true,
          useErrorDialogs: true,
          stickyAuth: true,
        ),
      );
}

class BiometricUnlockException implements Exception {
  const BiometricUnlockException(this.message);

  final String message;

  @override
  String toString() => 'BiometricUnlockException: $message';
}

class BiometricUnlockGuard {
  BiometricUnlockGuard({BiometricAuthenticator? authenticator})
      : _authenticator = authenticator ?? LocalBiometricAuthenticator();

  final BiometricAuthenticator _authenticator;
  Future<bool>? _inFlight;

  Future<bool> unlock({String? localizedReason}) {
    final current = _inFlight;
    if (current != null) return current;
    final operation = _authenticate(localizedReason: localizedReason);
    _inFlight = operation;
    return operation.whenComplete(() {
      if (identical(_inFlight, operation)) _inFlight = null;
    });
  }

  Future<void> requireUnlock({String? localizedReason}) async {
    if (!await unlock(localizedReason: localizedReason)) {
      throw const BiometricUnlockException('Biometric authentication was not completed.');
    }
  }

  Future<bool> _authenticate({String? localizedReason}) async {
    try {
      final available = await _authenticator.canCheckBiometrics();
      final supported = await _authenticator.isDeviceSupported();
      final enrolled = await _authenticator.getAvailableBiometrics();
      if (!available || !supported || enrolled.isEmpty) return false;
      return await _authenticator.authenticate(localizedReason: localizedReason);
    } catch (_) {
      return false;
    }
  }
}
