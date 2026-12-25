import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/core/theme/theme_controller.dart';
import 'package:worksphere_app/features/settings/presentation/settings_screen.dart';

class _MemoryThemePreferenceStore implements ThemePreferenceStore {
  String? value;

  @override
  Future<String?> read() async => value;

  @override
  Future<void> write(String value) async => this.value = value;
}

void main() {
  group('WorkSphereThemeController', () {
    test('defaults to light when no preference exists', () async {
      final controller = WorkSphereThemeController(
        preferenceStore: _MemoryThemePreferenceStore(),
      );
      addTearDown(controller.dispose);

      await controller.restore();

      expect(controller.theme, WorkSphereTheme.light);
      expect(controller.materialThemeMode, ThemeMode.light);
    });

    test('persists and restores the selected theme', () async {
      final store = _MemoryThemePreferenceStore();
      final controller = WorkSphereThemeController(preferenceStore: store);
      addTearDown(controller.dispose);

      controller.select(WorkSphereTheme.dark);
      await Future<void>.delayed(Duration.zero);
      expect(store.value, 'dark');

      final restarted = WorkSphereThemeController(preferenceStore: store);
      addTearDown(restarted.dispose);
      await restarted.restore();

      expect(restarted.theme, WorkSphereTheme.dark);
      expect(restarted.materialThemeMode, ThemeMode.dark);
    });

    test('falls back safely for an invalid stored value', () async {
      final store = _MemoryThemePreferenceStore()..value = 'solarized';
      final controller = WorkSphereThemeController(preferenceStore: store);
      addTearDown(controller.dispose);

      await controller.restore();

      expect(controller.theme, WorkSphereTheme.light);
    });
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
  });
}
