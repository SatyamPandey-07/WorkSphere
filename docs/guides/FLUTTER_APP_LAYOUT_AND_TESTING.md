# Flutter App Layout and Local Checks

WorkSphere has two independent Flutter packages. They serve different app surfaces and have separate `pubspec.yaml` files, dependencies, and test suites.

| Directory | Purpose | Main code |
| --- | --- | --- |
| `apps/flutter/` | Feature-modular WorkSphere app | `lib/core/` contains shared app services; `lib/features/` contains feature modules such as bookings, venue discovery, and Solana escrow. |
| `mobile/` | Companion mobile app | `lib/features/` contains mobile features such as NomadDesk passes; `lib/screens/` contains app screens. |

Start each command block from the repository root, using a fresh terminal or returning to the root between blocks. The commands are chained so a failed directory change or check stops the remaining commands instead of running them from the wrong directory. Use a Flutter SDK version that satisfies the package's SDK constraints in its `pubspec.yaml`.

## Check `apps/flutter/`

```sh
cd apps/flutter &&
  flutter pub get &&
  dart format lib test &&
  flutter analyze --fatal-infos &&
  flutter test
```

## Check `mobile/`

```sh
cd mobile &&
  flutter pub get &&
  dart format lib test &&
  flutter analyze --fatal-infos &&
  flutter test
```

Both directories can be checked independently; changes in one package do not automatically run the other package's tests.
