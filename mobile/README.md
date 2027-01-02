# WorkSphere mobile companion

`mobile/` contains the `worksphere_mobile` companion app, including NomadDesk
passes. The Android release workflow builds its APKs from this directory.
[`apps/flutter/`](../apps/flutter/README.md) is the separate feature-modular
WorkSphere client, with its own dependencies, SDK constraints, and tests. See the
[Flutter layout and testing guide](../docs/guides/FLUTTER_APP_LAYOUT_AND_TESTING.md)
for commands for both packages.

## Prerequisites

- Install the [Flutter SDK](https://docs.flutter.dev/install) and add its
  `bin` directory to your PATH. Flutter includes Dart. This package requires
  Dart `>=3.3.0 <4.0.0`, and the
  [release workflow](../.github/workflows/release-flutter.yml) uses Flutter
  `3.50.4` for `mobile/`.
- For APK builds, install Android Studio with the Android SDK, command-line
  tools, and build tools. Use JDK 17 to match the release workflow. Accept the
  SDK licenses with `flutter doctor --android-licenses` and check the Android
  toolchain with `flutter doctor`. See the
  [Flutter Android setup guide](https://docs.flutter.dev/platform-integration/android/setup).

## Run tests

From the repository root, enter `mobile/`, install its dependencies, and run
its unit and widget tests. These tests do not require Android scaffolding or
an emulator.

```sh
cd mobile
flutter pub get
flutter test
```

## Build release APKs

Stay in `mobile/`. The repository does not track an `android/` directory for
this package. If it is missing, generate it using the same command as the
release workflow:

```sh
flutter create --platforms=android --project-name worksphere_mobile .
```

Then build one release APK per supported Android architecture:

```sh
flutter build apk --release --split-per-abi
```

Find the generated APKs in `mobile/build/app/outputs/flutter-apk/`. For a
single APK that includes all supported architectures, run
`flutter build apk --release`. See Flutter's
[Android release guide](https://docs.flutter.dev/deployment/android#build-an-apk)
for APK output details and signing instructions.
