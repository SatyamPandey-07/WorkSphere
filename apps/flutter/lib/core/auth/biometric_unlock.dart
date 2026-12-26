import 'package:flutter/services.dart';
import 'package:local_auth/error_codes.dart' as auth_error;
import 'package:local_auth/local_auth.dart';

/// Platform abstraction for checking device biometric enrollment and prompting authentication.
abstract interface class BiometricAuthenticator {
  /// Returns `true` if biometric hardware is currently available for checks.
  Future<bool> canCheckBiometrics();

  /// Returns `true` if the device supports local authentication.
  Future<bool> isDeviceSupported();

  /// Lists enrolled biometric modalities on the device.
  Future<List<BiometricType>> getAvailableBiometrics();

  /// Prompts the user to authenticate with enrolled biometrics.
  ///
  /// [localizedReason] overrides the OS prompt label; when omitted, the default message is used.
  Future<bool> authenticate({String? localizedReason});
}

/// Default [BiometricAuthenticator] backed by `local_auth`.
class LocalBiometricAuthenticator implements BiometricAuthenticator {
  /// Creates an authenticator wrapping [auth], or a default [LocalAuthentication] instance.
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

  /// Prompts biometric-only OS authentication (`biometricOnly: true`, `stickyAuth: true`).
  ///
  /// Translates `local_auth`'s `permanentlyLockedOut` [PlatformException] into
  /// [BiometricPermanentlyLockedOutException] so callers can revoke cached credentials.
  @override
  Future<bool> authenticate({String? localizedReason}) async {
    try {
      return await _auth.authenticate(
        localizedReason:
            localizedReason ?? 'Verify your identity to continue.',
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

/// Thrown when OS biometric authentication enters permanent lockout after repeated failures.
class BiometricPermanentlyLockedOutException implements Exception {
  const BiometricPermanentlyLockedOutException();
}

/// Thrown by [BiometricUnlockGuard.requireUnlock] when biometric verification fails or is unavailable.
class BiometricUnlockException implements Exception {
  const BiometricUnlockException(this.message);

  final String message;

  @override
  String toString() => 'BiometricUnlockException: $message';
}

/// Coordinates single-flight biometric unlock checks and permanent-lockout credential cleanup.
///
/// ### Lock States & Fallback Flows
/// - **Unavailable / unenrolled hardware:** When `canCheckBiometrics()`, `isDeviceSupported()`, or
///   `getAvailableBiometrics()` indicates biometrics are absent or unconfigured, [unlock] fails closed
///   by returning `false` so callers fall back to interactive Clerk sign-in or foreground deferral.
/// - **Permanent OS lockout:** Catching [BiometricPermanentlyLockedOutException] invokes
///   `onPermanentLockout` (typically wired to [SecureSessionManager.clearAfterBiometricLockout])
///   before returning `false`.
/// - **Transient errors / user cancel:** Unexpected exceptions fail closed (`false`) without
///   clearing credentials unless permanently locked out.
class BiometricUnlockGuard {
  /// Creates a guard using [authenticator] and optional permanent-lockout hook [onPermanentLockout].
  BiometricUnlockGuard({
    BiometricAuthenticator? authenticator,
    Future<void> Function()? onPermanentLockout,
  })  : _authenticator = authenticator ?? LocalBiometricAuthenticator(),
        _onPermanentLockout = onPermanentLockout;

  final BiometricAuthenticator _authenticator;
  final Future<void> Function()? _onPermanentLockout;
  Future<bool>? _inFlight;
  String? _inFlightReason;

  /// Requests biometric unlock, coalescing concurrent calls onto the same in-flight prompt.
  ///
  /// Calls that share the in-flight [localizedReason] reuse its result. A call
  /// with a different reason waits for the current prompt and reuses a successful
  /// result; a failed prompt is retried with the newer reason so the OS prompt
  /// label always matches the requesting action.
  Future<bool> unlock({String? localizedReason}) async {
    final current = _inFlight;
    if (current != null) {
      if (_inFlightReason == localizedReason) return current;
      if (await current) return true;
    }
    final operation = _authenticate(localizedReason: localizedReason);
    _inFlight = operation;
    _inFlightReason = localizedReason;
    return operation.whenComplete(() {
      if (identical(_inFlight, operation)) {
        _inFlight = null;
        _inFlightReason = null;
      }
    });
  }

  /// Ensures biometric verification succeeds or throws [BiometricUnlockException].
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
    } on BiometricPermanentlyLockedOutException {
      await _onPermanentLockout?.call();
      return false;
    } catch (_) {
      return false;
    }
  }
}
