import 'package:flutter_test/flutter_test.dart';
import '../../../lib/core/theme/theme_controller.dart';

class FakeThemeStorage implements ThemeStorage {
  FakeThemeStorage({this.initialValue, this.throwOnRead = false, this.throwOnWrite = false});

  String? initialValue;
  final bool throwOnRead;
  final bool throwOnWrite;
  final List<String> writes = <String>[];

  @override
  Future<String?> read(String key) async {
    if (throwOnRead) {
      throw Exception('read failure');
    }
    return initialValue;
  }

  @override
  Future<void> write(String key, String value) async {
    if (throwOnWrite) {
      throw Exception('write failure');
    }
    initialValue = value;
    writes.add(value);
  }
}

void main() {
  group('ThemeController', () {
    test('falls back safely to system when no theme is persisted', () async {
      final storage = FakeThemeStorage();
      final controller = ThemeController(storage: storage);
 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217

 feat/flutter-pending-draft-badge
 main

      final loaded = await controller.loadTheme();

      expect(loaded, AppThemeMode.system);
      expect(controller.themeMode, AppThemeMode.system);
      expect(controller.isInitialized, isTrue);
    });

    test('restores persisted dark and highContrast themes on initialization', () async {
      final darkController = ThemeController(storage: FakeThemeStorage(initialValue: 'dark'));
      await darkController.loadTheme();
      expect(darkController.themeMode, AppThemeMode.dark);

      final hcController = ThemeController(storage: FakeThemeStorage(initialValue: 'highContrast'));
      await hcController.loadTheme();
      expect(hcController.themeMode, AppThemeMode.highContrast);
    });

    test('falls back safely on invalid value or storage read error', () async {
      final invalidController = ThemeController(
        storage: FakeThemeStorage(initialValue: 'neon_mode'),
        defaultTheme: AppThemeMode.light,
      );
      await invalidController.loadTheme();
      expect(invalidController.themeMode, AppThemeMode.light);

      final errorController = ThemeController(
        storage: FakeThemeStorage(throwOnRead: true),
        defaultTheme: AppThemeMode.system,
      );
      await errorController.loadTheme();
      expect(errorController.themeMode, AppThemeMode.system);
    });

    test('updates UI immediately and persists asynchronously without blocking', () async {
      final storage = FakeThemeStorage();
      final controller = ThemeController(storage: storage);

      var notified = 0;
      controller.addListener(() => notified++);

      await controller.setTheme(AppThemeMode.highContrast);
      expect(controller.themeMode, AppThemeMode.highContrast);
      expect(notified, 1);

      await Future<void>.delayed(Duration.zero);
      expect(storage.writes, ['highContrast']);
    });

 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217

    test('swallows storage write errors without crashing', () async {
      final storage = FakeThemeStorage(throwOnWrite: true);
      final controller = ThemeController(storage: storage);

      await controller.setTheme(AppThemeMode.dark);
      await Future<void>.delayed(Duration.zero);

      expect(controller.themeMode, AppThemeMode.dark);
    });
 main


      final loaded = await controller.loadTheme();

      expect(loaded, AppThemeMode.system);
      expect(controller.themeMode, AppThemeMode.system);
      expect(controller.isInitialized, isTrue);
    });

    test('restores persisted dark and highContrast themes on initialization', () async {
      final darkController = ThemeController(storage: FakeThemeStorage(initialValue: 'dark'));
      await darkController.loadTheme();
      expect(darkController.themeMode, AppThemeMode.dark);

      final hcController = ThemeController(storage: FakeThemeStorage(initialValue: 'highContrast'));
      await hcController.loadTheme();
      expect(hcController.themeMode, AppThemeMode.highContrast);
    });

    test('falls back safely on invalid value or storage read error', () async {
      final invalidController = ThemeController(
        storage: FakeThemeStorage(initialValue: 'neon_mode'),
        defaultTheme: AppThemeMode.light,
      );
      await invalidController.loadTheme();
      expect(invalidController.themeMode, AppThemeMode.light);

      final errorController = ThemeController(
        storage: FakeThemeStorage(throwOnRead: true),
        defaultTheme: AppThemeMode.system,
      );
      await errorController.loadTheme();
      expect(errorController.themeMode, AppThemeMode.system);
    });

    test('updates UI immediately and persists asynchronously without blocking', () async {
      final storage = FakeThemeStorage();
      final controller = ThemeController(storage: storage);

      var notified = 0;
      controller.addListener(() => notified++);

      await controller.setTheme(AppThemeMode.highContrast);
      expect(controller.themeMode, AppThemeMode.highContrast);
      expect(notified, 1);

      await Future<void>.delayed(Duration.zero);
      expect(storage.writes, ['highContrast']);
 fix/flutter-router-deep-link-hardening
    });

    test('swallows storage write errors without crashing', () async {
      final storage = FakeThemeStorage(throwOnWrite: true);
      final controller = ThemeController(storage: storage);

      await controller.setTheme(AppThemeMode.dark);
      await Future<void>.delayed(Duration.zero);

      expect(controller.themeMode, AppThemeMode.dark);
    });

    });

 feat/flutter-theme-persistence
 main
    test('swallows storage write errors without crashing', () async {
      final storage = FakeThemeStorage(throwOnWrite: true);
      final controller = ThemeController(storage: storage);

      await controller.setTheme(AppThemeMode.dark);
      await Future<void>.delayed(Duration.zero);

      expect(controller.themeMode, AppThemeMode.dark);
    });

  testWidgets('selects all themes and applies high-contrast colors', (
    tester,
  ) async {
    final controller = WorkSphereThemeController(
      preferenceStore: _MemoryThemePreferenceStore(),
    );
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      AnimatedBuilder(
        animation: controller,
        builder: (context, _) => MaterialApp(
          theme: themeDataFor(controller.theme),
          home: SettingsScreen(themeController: controller),
        ),
      ),
    );

    await tester.tap(find.text('Dark'));
    await tester.pumpAndSettle();
    expect(controller.theme, WorkSphereTheme.dark);

    await tester.tap(find.text('High contrast'));
    await tester.pumpAndSettle();
    expect(controller.theme, WorkSphereTheme.highContrast);
    expect(
      Theme.of(tester.element(find.byType(SettingsScreen)))
          .colorScheme
          .onSurface,
      Colors.black,
    );
    expect(
      Theme.of(tester.element(find.byType(SettingsScreen))).colorScheme.surface,
      Colors.white,
    );

    await tester.tap(find.text('Light'));
    await tester.pumpAndSettle();
    expect(controller.theme, WorkSphereTheme.light);
 main
  });

  testWidgets('theme controls have accessible labels and tap targets', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();

    final controller = WorkSphereThemeController(
      preferenceStore: _MemoryThemePreferenceStore(),
    );
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(home: SettingsScreen(themeController: controller)),
    );

    for (final label in ['Light', 'Dark', 'High contrast']) {
      expect(find.bySemanticsLabel(label), findsOneWidget);
    }

    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    handle.dispose();
 main
 main
 main
 main
  });
}
