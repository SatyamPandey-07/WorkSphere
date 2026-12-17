# Flutter Biometric Unlock & Clerk JWT Session Manager Setup

## 1. Overview

The WorkSphere Flutter client combines two core security modules under `apps/flutter/lib/core/auth/`:

1. **[`biometric_unlock.dart`](../../apps/flutter/lib/core/auth/biometric_unlock.dart)** — Wraps `local_auth` via `LocalBiometricAuthenticator` and `BiometricUnlockGuard` to gate sensitive actions and session unlocks behind device biometrics (Face ID, Touch ID, or Android BiometricPrompt).
2. **[`session_manager.dart`](../../apps/flutter/lib/core/auth/session_manager.dart)** — Manages Clerk JWT credentials in platform-encrypted storage (`flutter_secure_storage`) via `SecureSessionManager`, validates JWT expiration claims, coalesces proactive token refreshes, and revalidates tokens on app resume via `SessionLifecycleObserver`.

---

## 2. Platform Configuration (iOS & Android)

### 2.1 iOS (`ios/Runner/Info.plist`)

iOS requires `NSFaceIDUsageDescription` in `apps/flutter/ios/Runner/Info.plist`. Without this key, invoking Face ID via `local_auth` terminates the app with a privacy-violation crash.

```xml
<key>NSFaceIDUsageDescription</key>
<string>Verify your identity to unlock your WorkSphere session and confirm sensitive actions.</string>
```

- Touch ID does not require a separate `Info.plist` key, but `NSFaceIDUsageDescription` must be present for all iOS builds targeting Face ID devices.

### 2.2 Android (`AndroidManifest.xml` & `MainActivity`)

Add the biometric permission to [`apps/flutter/android/app/src/main/AndroidManifest.xml`](../../apps/flutter/android/app/src/main/AndroidManifest.xml):

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <!-- Required for Android BiometricPrompt (API 28+) -->
    <uses-permission android:name="android.permission.USE_BIOMETRIC" />
    <!-- Optional: legacy fingerprint support on API 23-27 -->
    <uses-permission android:name="android.permission.USE_FINGERPRINT" />
    ...
</manifest>
```

#### `FlutterFragmentActivity` Requirement

Android's `BiometricPrompt` requires a `FragmentActivity` host. Ensure the Android activity extends `FlutterFragmentActivity` (from `io.flutter.embedding.android.FlutterFragmentActivity`) instead of `FlutterActivity` when integrating `local_auth`.

---

## 3. Biometric Unlock Flow (`biometric_unlock.dart`)

`BiometricUnlockGuard` enforces safe, non-overlapping biometric prompts:

1. **In-Flight Coalescing (`_inFlight`)**: Concurrent calls to `unlock()` share the active `Future<bool>` instead of launching duplicate OS authentication sheets, clearing `_inFlight` when complete.
2. **Pre-Flight Hardware & Enrollment Checks**: Before prompting, `_authenticate()` verifies:
   - `await _authenticator.canCheckBiometrics()` is `true`
   - `await _authenticator.isDeviceSupported()` is `true`
   - `await _authenticator.getAvailableBiometrics()` is non-empty
     If any check fails (or throws), `unlock()` returns `false` safely.
3. **Strict Biometric Options**: `LocalBiometricAuthenticator.authenticate()` passes:
   - `biometricOnly: true` (disallows fallback to weak device PIN/pattern in `local_auth` prompt)
   - `useErrorDialogs: true`
   - `stickyAuth: true` (retains auth state if the app temporarily backgrounds during system dialogs)
4. **Hard Gate Helper (`requireUnlock`)**: Calls `unlock()` and throws `BiometricUnlockException('Biometric authentication was not completed.')` if authentication returns `false`.

---

## 4. Clerk JWT Session Manager (`session_manager.dart`)

`SecureSessionManager` persists credentials using `FlutterSecureCredentialStore` (`flutter_secure_storage` — Keychain on iOS, EncryptedSharedPreferences/Keystore on Android):

- **Storage Keys**:
  - `worksphere.clerk.access-token`
  - `worksphere.clerk.refresh-token`
  - `worksphere.clerk.access-token-expiry`
- **JWT Validation**: `saveCredentials()` and `readCredentials()` verify the token has 3 dot-separated segments, a numeric `exp` claim, and is not expired. Invalid or expired credentials trigger `clear()`.
- **Proactive Refresh (`refreshSkew = 1 minute`)**: `getAccessToken(refreshIfNeeded: true)` refreshes the token via `ClerkTokenRefresher.refreshAccessToken()` if the JWT expires within 1 minute, coalescing concurrent refreshes via `_refreshInFlight`.
- **Lifecycle Revalidation**: Registering `SessionLifecycleObserver(manager)` listens for `AppLifecycleState.resumed` and calls `manager.revalidateOnResume()`.

---

## 5. Relevant Tests

- [`apps/flutter/test/core/auth/session_manager_test.dart`](../../apps/flutter/test/core/auth/session_manager_test.dart)
- [`apps/flutter/test/core/auth/sensitive_action_guard_test.dart`](../../apps/flutter/test/core/auth/sensitive_action_guard_test.dart)
