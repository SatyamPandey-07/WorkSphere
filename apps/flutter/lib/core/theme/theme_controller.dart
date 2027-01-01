import 'dart:async';
import 'package:flutter/material.dart';

/// Supported application themes.
enum AppThemeMode {
  light,
  dark,
  highContrast,
  system,
}

typedef WorkSphereTheme = AppThemeMode;
typedef WorkSphereThemeController = ThemeController;

ThemeData themeDataFor(AppThemeMode mode) {
  switch (mode) {
    case AppThemeMode.dark:
      return ThemeData.dark(useMaterial3: true);
    case AppThemeMode.highContrast:
      return ThemeData.from(
        colorScheme: const ColorScheme.highContrastDark(),
        useMaterial3: true,
      );
    case AppThemeMode.light:
    case AppThemeMode.system:
      return ThemeData.light(useMaterial3: true);
  }
}

/// Injectable key-value storage interface so ThemeController can use
/// SharedPreferences in production and an in-memory fake in unit tests.
abstract class ThemeStorage {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
}

/// Default in-memory fallback storage used if no platform store is injected.
class InMemoryThemeStorage implements ThemeStorage {
  final Map<String, String> _data = <String, String>{};

  @override
  Future<String?> read(String key) async => _data[key];

  @override
  Future<void> write(String key, String value) async {
    _data[key] = value;
  }
}

/// Persists and restores the user's selected theme asynchronously without
/// blocking UI updates.
class ThemeController extends ChangeNotifier {
  ThemeController({
    ThemeStorage? storage,
    AppThemeMode defaultTheme = AppThemeMode.system,
    this.storageKey = 'app_theme_mode',
  })  : _storage = storage ?? InMemoryThemeStorage(),
        _themeMode = defaultTheme;

  final ThemeStorage _storage;
  final String storageKey;

  AppThemeMode _themeMode;
  AppThemeMode get themeMode => _themeMode;
  AppThemeMode get theme => _themeMode;

  ThemeMode get materialThemeMode {
    switch (_themeMode) {
      case AppThemeMode.light:
        return ThemeMode.light;
      case AppThemeMode.dark:
      case AppThemeMode.highContrast:
        return ThemeMode.dark;
      case AppThemeMode.system:
        return ThemeMode.system;
    }
  }

  Future<AppThemeMode> restore() => loadTheme();
  Future<void> select(AppThemeMode mode) => setTheme(mode);

  bool _initialized = false;
  bool get isInitialized => _initialized;

  /// Loads the persisted theme from storage, safely falling back to
  /// [fallback] (or the constructor's defaultTheme) on missing/invalid values
  /// or storage read errors.
  Future<AppThemeMode> loadTheme({AppThemeMode? fallback}) async {
    final safeFallback = fallback ?? _themeMode;
    try {
      final raw = await _storage.read(storageKey);
      _themeMode = _parseTheme(raw, safeFallback);
    } catch (_) {
      _themeMode = safeFallback;
    } finally {
      _initialized = true;
      notifyListeners();
    }
    return _themeMode;
  }

  /// Updates the active theme immediately for a responsive UI and persists
  /// the selection asynchronously without blocking callers.
  Future<void> setTheme(AppThemeMode mode) async {
    if (_themeMode == mode) return;
    _themeMode = mode;
    notifyListeners();

    unawaited(_persistSafely(mode));
  }

  Future<void> _persistSafely(AppThemeMode mode) async {
    try {
      await _storage.write(storageKey, mode.name);
    } catch (_) {
      // Swallow storage write errors so UI updates never throw or stall.
    }
  }

  static AppThemeMode _parseTheme(String? raw, AppThemeMode fallback) {
    if (raw == null || raw.isEmpty) return fallback;
    switch (raw.trim().toLowerCase()) {
      case 'light':
        return AppThemeMode.light;
      case 'dark':
        return AppThemeMode.dark;
      case 'highcontrast':
      case 'high_contrast':
        return AppThemeMode.highContrast;
      case 'system':
        return AppThemeMode.system;
      default:
        return fallback;
    }
  }
}
