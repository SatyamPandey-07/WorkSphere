import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

const String themePreferenceKey = 'worksphere.theme';

enum WorkSphereTheme {
  light('light'),
  dark('dark'),
  highContrast('high-contrast');

  const WorkSphereTheme(this.storageValue);

  final String storageValue;

  static WorkSphereTheme fromStorage(String? value) {
    return WorkSphereTheme.values.firstWhere(
      (theme) => theme.storageValue == value,
      orElse: () => WorkSphereTheme.light,
    );
  }
}

abstract interface class ThemePreferenceStore {
  Future<String?> read();

  Future<void> write(String value);
}

class SecureThemePreferenceStore implements ThemePreferenceStore {
  SecureThemePreferenceStore({FlutterSecureStorage? storage})
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read() => _storage.read(key: themePreferenceKey);

  @override
  Future<void> write(String value) =>
      _storage.write(key: themePreferenceKey, value: value);
}

class WorkSphereThemeController extends ChangeNotifier {
  WorkSphereThemeController({ThemePreferenceStore? preferenceStore})
      : _preferenceStore = preferenceStore ?? SecureThemePreferenceStore();

  final ThemePreferenceStore _preferenceStore;
  WorkSphereTheme _theme = WorkSphereTheme.light;
  Future<void> _pendingWrite = Future<void>.value();
  int _restoreGeneration = 0;

  WorkSphereTheme get theme => _theme;

  ThemeMode get materialThemeMode {
    switch (_theme) {
      case WorkSphereTheme.light:
      case WorkSphereTheme.highContrast:
        return ThemeMode.light;
      case WorkSphereTheme.dark:
        return ThemeMode.dark;
    }
  }

  Future<void> restore() async {
    final generation = ++_restoreGeneration;
    try {
      final stored = await _preferenceStore.read();
      if (generation != _restoreGeneration) return;
      _setTheme(WorkSphereTheme.fromStorage(stored));
    } catch (_) {
      // A missing or unavailable preference must never prevent app startup.
      if (generation == _restoreGeneration) _setTheme(WorkSphereTheme.light);
    }
  }

  void select(WorkSphereTheme theme) {
    if (_theme == theme) return;
    _setTheme(theme);
    _pendingWrite = _pendingWrite
        .catchError((_) {})
        .then((_) => _preferenceStore.write(theme.storageValue));
  }

  void _setTheme(WorkSphereTheme theme) {
    if (_theme == theme) return;
    _theme = theme;
    notifyListeners();
  }
}

ThemeData buildLightTheme() {
  return ThemeData(
    colorSchemeSeed: Colors.indigo,
    brightness: Brightness.light,
    useMaterial3: true,
  );
}

ThemeData buildDarkTheme() {
  return ThemeData(
    colorSchemeSeed: Colors.indigo,
    brightness: Brightness.dark,
    useMaterial3: true,
  );
}

ThemeData buildHighContrastTheme() {
  const scheme = ColorScheme(
    brightness: Brightness.light,
    primary: Colors.black,
    onPrimary: Colors.white,
    secondary: Colors.black,
    onSecondary: Colors.white,
    error: Color(0xffb00020),
    onError: Colors.white,
    surface: Colors.white,
    onSurface: Colors.black,
    outline: Colors.black,
  );
  return ThemeData(
    colorScheme: scheme,
    brightness: Brightness.light,
    useMaterial3: true,
    scaffoldBackgroundColor: Colors.white,
    appBarTheme: const AppBarTheme(
      backgroundColor: Colors.black,
      foregroundColor: Colors.white,
    ),
    cardTheme: const CardThemeData(
      color: Colors.white,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        side: BorderSide(color: Colors.black, width: 2),
      ),
    ),
    dividerTheme: const DividerThemeData(color: Colors.black, thickness: 2),
    focusColor: Colors.black,
    inputDecorationTheme: const InputDecorationTheme(
      enabledBorder: OutlineInputBorder(
        borderSide: BorderSide(color: Colors.black, width: 2),
      ),
      focusedBorder: OutlineInputBorder(
        borderSide: BorderSide(color: Colors.black, width: 3),
      ),
    ),
  );
}

ThemeData themeDataFor(WorkSphereTheme theme) {
  switch (theme) {
    case WorkSphereTheme.light:
      return buildLightTheme();
    case WorkSphereTheme.dark:
      return buildDarkTheme();
    case WorkSphereTheme.highContrast:
      return buildHighContrastTheme();
  }
}
