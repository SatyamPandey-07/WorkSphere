import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Key-value secure storage abstraction used by [SecureSessionManager].
abstract interface class SecureCredentialStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

/// Default [SecureCredentialStore] backed by [FlutterSecureStorage] (Keychain / EncryptedSharedPreferences).
class FlutterSecureCredentialStore implements SecureCredentialStore {
  FlutterSecureCredentialStore({FlutterSecureStorage? storage})
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read(String key) => _storage.read(key: key);

  @override
  Future<void> write(String key, String value) =>
      _storage.write(key: key, value: value);

  @override
  Future<void> delete(String key) => _storage.delete(key: key);
}

abstract interface class ClerkTokenRefresher {
  /// Uses an already authenticated Clerk session to obtain a fresh JWT.
  /// Implementations must not create a session from a stored JWT.
  Future<String?> refreshAccessToken();
}

/// In-memory view of persisted session tokens and expiry timestamp.
class SessionCredentials {
  const SessionCredentials({
    required this.accessToken,
    required this.expiresAt,
    this.refreshToken,
  });

  final String accessToken;
  final DateTime expiresAt;
  final String? refreshToken;

  /// Returns `true` when [expiresAt] is at or before [now] (UTC).
  bool isExpired([DateTime? now]) =>
      !expiresAt.isAfter((now ?? DateTime.now()).toUtc());
}

/// Thrown when supplied credentials are malformed, missing expiry claims, or already expired.
class SessionUnavailableException implements Exception {
  const SessionUnavailableException(this.message);

  final String message;

  @override
  String toString() => 'SessionUnavailableException: $message';
}

/// Manages persisted Clerk session credentials, JWT expiry checks, and lock/fallback cleanup.
///
/// ### Secure Storage Keys
/// - [accessTokenKey] (`'worksphere.clerk.access-token'`): short-lived Clerk session JWT.
/// - [refreshTokenKey] (`'worksphere.clerk.refresh-token'`): optional refresh token; deleted when absent/blank.
/// - [expiryKey] (`'worksphere.clerk.access-token-expiry'`): UTC ISO-8601 expiry parsed from the JWT `exp` claim.
///
/// ### Fallback & Lock States
/// - Corrupted/unreadable storage entries, mismatched expiry, or expired JWTs trigger [clear] and
///   return `null` so startup falls back to a signed-out state.
/// - Tokens within [refreshSkew] (1 minute) of expiry invoke [ClerkTokenRefresher.refreshAccessToken]
///   via a single coalesced in-flight future; missing or failing refresh clears cached keys cleanly.
/// - On permanent OS biometric lockout, [BiometricUnlockGuard] invokes [clearAfterBiometricLockout] to wipe keys.
class SecureSessionManager {
  /// Creates a session manager using [store], optional [tokenRefresher], and injectable [clock].
  SecureSessionManager({
    SecureCredentialStore? store,
    ClerkTokenRefresher? tokenRefresher,
    DateTime Function()? clock,
  })  : _store = store ?? FlutterSecureCredentialStore(),
        _tokenRefresher = tokenRefresher,
        _clock = clock ?? DateTime.now;

  /// Keychain/keystore key storing the active Clerk access JWT (`worksphere.clerk.access-token`).
  static const accessTokenKey = 'worksphere.clerk.access-token';

  /// Keychain/keystore key storing the optional refresh token (`worksphere.clerk.refresh-token`).
  static const refreshTokenKey = 'worksphere.clerk.refresh-token';

  /// Keychain/keystore key storing the UTC ISO-8601 token expiration (`worksphere.clerk.access-token-expiry`).
  static const expiryKey = 'worksphere.clerk.access-token-expiry';

  /// Lead window before JWT expiration that triggers proactive background token refresh.
  static const refreshSkew = Duration(minutes: 1);

  final SecureCredentialStore _store;
  final ClerkTokenRefresher? _tokenRefresher;
  final DateTime Function() _clock;
  Future<String?>? _refreshInFlight;

  Future<void> saveCredentials({
    required String accessToken,
    required DateTime expiresAt,
    String? refreshToken,
  }) async {
    final token = accessToken.trim();
    final tokenExpiry = _jwtExpiry(token);
    if (token.isEmpty ||
        tokenExpiry == null ||
        _isExpired(tokenExpiry) ||
        _isExpired(expiresAt.toUtc())) {
      throw const SessionUnavailableException('Invalid session credentials.');
    }
    await _store.write(accessTokenKey, token);
    await _store.write(expiryKey, tokenExpiry.toUtc().toIso8601String());
    if (refreshToken == null || refreshToken.trim().isEmpty) {
      await _store.delete(refreshTokenKey);
    } else {
      await _store.write(refreshTokenKey, refreshToken.trim());
    }
  }

  Future<SessionCredentials?> readCredentials() async {
    final String? token;
    final String? expiry;
    try {
      token = await _store.read(accessTokenKey);
      expiry = await _store.read(expiryKey);
    } catch (_) {
      await clear();
      return null;
    }
    if (token == null && expiry == null) return null;
    if (token == null || expiry == null || token.isEmpty) {
      await clear();
      return null;
    }
    final expiresAt = DateTime.tryParse(expiry)?.toUtc();
    if (expiresAt == null || !_isJwt(token) || _isExpired(expiresAt)) {
      await clear();
      return null;
    }
    try {
      return SessionCredentials(
        accessToken: token,
        expiresAt: expiresAt,
        refreshToken: await _store.read(refreshTokenKey),
      );
    } catch (_) {
      await clear();
      return null;
    }
  }

  Future<String?> getAccessToken({bool refreshIfNeeded = true}) async {
    final credentials = await readCredentials();
    if (credentials == null) return null;
    final shouldRefresh = refreshIfNeeded &&
        credentials.expiresAt.difference(_clock().toUtc()) <= refreshSkew;
    if (!shouldRefresh) return credentials.accessToken;
    return _refreshAccessToken();
  }

  Future<String?> refreshAccessToken() => _refreshAccessToken();

  Future<String?> _refreshAccessToken() {
    final current = _refreshInFlight;
    if (current != null) return current;
    final operation = _performRefresh();
    _refreshInFlight = operation;
    return operation.whenComplete(() {
      if (identical(_refreshInFlight, operation)) _refreshInFlight = null;
    });
  }

  Future<String?> _performRefresh() async {
    final refresher = _tokenRefresher;
    if (refresher == null) {
      await clear();
      return null;
    }
    try {
      final token = await refresher.refreshAccessToken();
      if (token == null || token.trim().isEmpty || !_isJwt(token)) {
        await clear();
        return null;
      }
      final expiry = _jwtExpiry(token);
      if (expiry == null || _isExpired(expiry)) {
        await clear();
        return null;
      }
      final existing = await _store.read(refreshTokenKey);
      await saveCredentials(
        accessToken: token,
        expiresAt: expiry,
        refreshToken: existing,
      );
      return token;
    } catch (_) {
      await clear();
      return null;
    }
  }

  /// Revalidates stored credentials (refreshing if near expiry) when the app returns to foreground.
  Future<void> revalidateOnResume() async {
    await getAccessToken(refreshIfNeeded: true);
  }

  /// Deletes all cached session keys ([accessTokenKey], [refreshTokenKey], [expiryKey]) safely.
  Future<void> clear() async {
    await Future.wait(<Future<void>>[
      _safeDelete(accessTokenKey),
      _safeDelete(refreshTokenKey),
      _safeDelete(expiryKey),
    ]);
  }

  Future<void> _safeDelete(String key) async {
    try {
      await _store.delete(key);
    } catch (_) {
      // Ignore keychain cleanup failures so startup falls back to signed-out.
    }
  }

  /// Removes cached session credentials after the OS permanently locks biometrics.
  Future<void> clearAfterBiometricLockout() => clear();

  bool _isExpired(DateTime expiry) => !expiry.isAfter(_clock().toUtc());

  bool _isJwt(String token) =>
      token.split('.').length == 3 && _jwtExpiry(token) != null;

  DateTime? _jwtExpiry(String token) {
    try {
      final parts = token.split('.');
      if (parts.length != 3) return null;
      final payload = jsonDecode(
        utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
      );
      final exp = payload is Map<String, dynamic> ? payload['exp'] : null;
      if (exp is! num || !exp.isFinite) return null;
      return DateTime.fromMillisecondsSinceEpoch(
        (exp * 1000).round(),
        isUtc: true,
      );
    } catch (_) {
      return null;
    }
  }
}

class SessionLifecycleObserver extends WidgetsBindingObserver {
  SessionLifecycleObserver(this.manager) {
    WidgetsBinding.instance.addObserver(this);
  }

  final SecureSessionManager manager;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(manager.revalidateOnResume());
    }
  }

  void dispose() => WidgetsBinding.instance.removeObserver(this);
}
