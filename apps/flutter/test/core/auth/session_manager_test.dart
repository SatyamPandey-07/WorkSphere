import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:local_auth/local_auth.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/core/auth/session_manager.dart';

class _MemoryStore implements SecureCredentialStore {
  final values = <String, String>{};

  @override
  Future<void> delete(String key) async {
    values.remove(key);
  }

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async => values[key] = value;
}

class _RefreshStub implements ClerkTokenRefresher {
  _RefreshStub(this.nextToken);

  String? nextToken;
  int calls = 0;

  @override
  Future<String?> refreshAccessToken() async {
    calls++;
    return nextToken;
  }
}

class _BiometricStub implements BiometricAuthenticator {
  _BiometricStub({this.result = true, this.enrolled = true});

  bool result;
  bool enrolled;
  int calls = 0;

  @override
  Future<bool> canCheckBiometrics() async => enrolled;

  @override
  Future<List<BiometricType>> getAvailableBiometrics() async =>
      enrolled ? <BiometricType>[BiometricType.fingerprint] : const [];

  @override
  Future<bool> isDeviceSupported() async => enrolled;

  @override
  Future<bool> authenticate({String? localizedReason}) async {
    calls++;
    return result;
  }
}

String _jwt(DateTime expiry) {
  String encode(Object value) => base64Url
      .encode(utf8.encode(jsonEncode(value)))
      .replaceAll('=', '');
  return '${encode({'alg': 'none'})}.${encode({'exp': expiry.millisecondsSinceEpoch ~/ 1000})}.';
}

void main() {
  final now = DateTime.utc(2030, 1, 1);

  test('securely saves and retrieves Clerk credentials', () async {
    final store = _MemoryStore();
    final manager = SecureSessionManager(store: store, clock: () => now);
    final token = _jwt(now.add(const Duration(hours: 1)));

    await manager.saveCredentials(
      accessToken: token,
      expiresAt: now.add(const Duration(hours: 1)),
      refreshToken: 'refresh-token',
    );
    final credentials = await manager.readCredentials();

    expect(credentials?.accessToken, token);
    expect(credentials?.refreshToken, 'refresh-token');
  });

  test('rejects missing, malformed, and expired credentials', () async {
    final store = _MemoryStore();
    final manager = SecureSessionManager(store: store, clock: () => now);

    expect(await manager.getAccessToken(), isNull);
    expect(
      () => manager.saveCredentials(
        accessToken: 'not-a-jwt',
        expiresAt: now.add(const Duration(hours: 1)),
      ),
      throwsA(isA<SessionUnavailableException>()),
    );
    await store.write(SecureSessionManager.accessTokenKey, _jwt(now.subtract(const Duration(minutes: 1))));
    await store.write(SecureSessionManager.expiryKey, now.toIso8601String());
    expect(await manager.getAccessToken(), isNull);
  });

  test('refreshes once for concurrent callers and clears on failure', () async {
    final store = _MemoryStore();
    final refresher = _RefreshStub(_jwt(now.add(const Duration(hours: 1))));
    final manager = SecureSessionManager(
      store: store,
      tokenRefresher: refresher,
      clock: () => now,
    );
    final expiring = _jwt(now.add(const Duration(seconds: 10)));
    await manager.saveCredentials(
      accessToken: expiring,
      expiresAt: now.add(const Duration(seconds: 10)),
    );

    await Future.wait(<Future<String?>>[
      manager.getAccessToken(),
      manager.getAccessToken(),
    ]);
    expect(refresher.calls, 1);

    refresher.nextToken = null;
    await manager.refreshAccessToken();
    expect(await manager.getAccessToken(), isNull);
  });

  test('logout clears every stored credential', () async {
    final store = _MemoryStore();
    final manager = SecureSessionManager(store: store, clock: () => now);
    await manager.clear();
    expect(store.values, isEmpty);
  });

  test('revalidates an expiring session when the app resumes', () async {
    final store = _MemoryStore();
    final refresher = _RefreshStub(_jwt(now.add(const Duration(hours: 1))));
    final manager = SecureSessionManager(
      store: store,
      tokenRefresher: refresher,
      clock: () => now,
    );
    await manager.saveCredentials(
      accessToken: _jwt(now.add(const Duration(seconds: 10))),
      expiresAt: now.add(const Duration(seconds: 10)),
    );

    await manager.revalidateOnResume();

    expect(refresher.calls, 1);
  });

  test('requires enrolled biometric authentication', () async {
    final auth = _BiometricStub();
    final guard = BiometricUnlockGuard(authenticator: auth);

    await guard.requireUnlock();
    expect(auth.calls, 1);

    auth.result = false;
    expect(guard.requireUnlock(), throwsA(isA<BiometricUnlockException>()));
  });

  test('blocks unavailable and cancelled biometric authentication', () async {
    final unavailable = _BiometricStub(enrolled: false);
    final cancelled = _BiometricStub(result: false);

    expect(
      BiometricUnlockGuard(authenticator: unavailable).requireUnlock(),
      throwsA(isA<BiometricUnlockException>()),
    );
    expect(
      BiometricUnlockGuard(authenticator: cancelled).requireUnlock(),
      throwsA(isA<BiometricUnlockException>()),
    );
  });

  test('clears cached credentials after permanent biometric lockout', () async {
    final store = _MemoryStore();
    final manager = SecureSessionManager(store: store, clock: () => now);
    final token = _jwt(now.add(const Duration(hours: 1)));
    await manager.saveCredentials(
      accessToken: token,
      expiresAt: now.add(const Duration(hours: 1)),
      refreshToken: 'refresh-token',
    );

    final authenticator = _PermanentlyLockedOutAuthenticator();
    final guard = BiometricUnlockGuard(
      authenticator: authenticator,
      onPermanentLockout: manager.clearAfterBiometricLockout,
    );

    await expectLater(
      guard.requireUnlock(),
      throwsA(isA<BiometricUnlockException>()),
    );
    expect(await manager.readCredentials(), isNull);
    expect(store.values, isEmpty);
  });

  test('deduplicates concurrent biometric prompts', () async {
    final auth = _BiometricStub();
    final guard = BiometricUnlockGuard(authenticator: auth);
    await Future.wait(<Future<bool>>[guard.unlock(), guard.unlock()]);
    expect(auth.calls, 1);
  });

  test('clears corrupted token payloads and falls back to signed-out', () async {
    final store = _MemoryStore();
    final manager = SecureSessionManager(store: store, clock: () => now);

    await store.write(
      SecureSessionManager.accessTokenKey,
      'header.%%%corrupted%%%.signature',
    );
    await store.write(
      SecureSessionManager.expiryKey,
      now.add(const Duration(hours: 1)).toIso8601String(),
    );
    await store.write(SecureSessionManager.refreshTokenKey, 'refresh-token');

    expect(await manager.readCredentials(), isNull);
    expect(await manager.getAccessToken(), isNull);
    expect(store.values, isEmpty);
  });

  test('falls back to signed-out when secure storage throws on read or delete',
      () async {
    final manager = SecureSessionManager(
      store: _ThrowingStore(),
      clock: () => now,
    );

    expect(await manager.readCredentials(), isNull);
    expect(await manager.getAccessToken(), isNull);
  });
}

class _PermanentlyLockedOutAuthenticator extends _BiometricStub {
  @override
  Future<bool> authenticate({String? localizedReason}) async {
    calls++;
    throw const BiometricPermanentlyLockedOutException();
  }
}

class _ThrowingStore implements SecureCredentialStore {
  @override
  Future<void> delete(String key) async {
    throw StateError('keychain delete failed for $key');
  }

  @override
  Future<String?> read(String key) async {
    throw StateError('keychain read failed for $key');
  }

  @override
  Future<void> write(String key, String value) async {
    throw StateError('keychain write failed for $key');
  }
}
