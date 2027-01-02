import 'dart:async';
import 'package:flutter/material.dart';

/// Supported application themes.
///
/// The name of each value is what [ThemeController] writes to storage
/// (`light`, `dark`, `highContrast`, `system`).
enum AppThemeMode {
  /// Always use the light theme.
  light,

  /// Always use the dark theme.
  dark,

  /// Use the high-contrast dark color scheme. Material treats this as a dark
  /// theme, see [ThemeController.materialThemeMode].
  highContrast,

  /// Follow the platform brightness setting. This is the default selection.
  ///
  /// [themeDataFor] returns the light theme for this value, and the platform
  /// switches to the dark theme through `MaterialApp.themeMode`.
  system,
}

/// Alias of [AppThemeMode] used by app code and the settings screen.
typedef WorkSphereTheme = AppThemeMode;

/// Alias of [ThemeController] used by app code and the settings screen.
typedef WorkSphereThemeController = ThemeController;

/// Builds the Material 3 [ThemeData] for [mode].
///
/// * [AppThemeMode.dark] returns the standard dark theme.
/// * [AppThemeMode.highContrast] returns a theme built from
///   [ColorScheme.highContrastDark].
/// * [AppThemeMode.light] and [AppThemeMode.system] both return the light
///   theme. Following the system brightness is done by `MaterialApp`, which
///   receives [ThemeController.materialThemeMode] together with a separate
///   dark theme.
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
  /// Returns the stored value for [key], or `null` if nothing is stored.
  ///
  /// May throw; [ThemeController.loadTheme] catches read errors.
  Future<String?> read(String key);

  /// Stores [value] under [key].
  ///
  /// May throw; [ThemeController] swallows write errors.
  Future<void> write(String key, String value);
}

/// Default in-memory fallback storage used if no platform store is injected.
///
/// Values live only as long as the instance, so a theme saved here is not
/// restored after the app restarts. Pass a [ThemeStorage] backed by platform
/// storage to [ThemeController] to keep the selection between launches.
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
///
/// The controller is a [ChangeNotifier]. Listen to it (for example with an
/// `AnimatedBuilder`) and rebuild when [theme] changes.
///
/// ## Lifecycle
///
/// 1. Create the controller, optionally with a [ThemeStorage] and a default
///    theme. The selected theme starts as the default, which is
///    [AppThemeMode.system] unless another one is passed.
/// 2. Call [restore] (or [loadTheme]) once at startup to read the saved theme.
/// 3. Call [select] (or [setTheme]) when the user picks a theme. The UI updates
///    right away and the choice is saved in the background.
///
/// ```dart
/// final controller = ThemeController(storage: myStorage);
/// await controller.restore();
///
/// MaterialApp(
///   theme: themeDataFor(controller.theme),
///   darkTheme: themeDataFor(AppThemeMode.dark),
///   themeMode: controller.materialThemeMode,
/// );
///
/// await controller.select(AppThemeMode.dark);
/// ```
///
/// ## Persistence and fallbacks
///
/// The selection is saved as the enum name under [storageKey]. When the
/// stored value is missing, empty, unrecognized, or cannot be read, the
/// controller keeps its fallback theme instead of throwing. With the default
/// settings that fallback is [AppThemeMode.system], so the app follows the
/// platform light or dark setting.
///
/// Without a [ThemeStorage] argument the controller uses
/// [InMemoryThemeStorage], which does not survive an app restart.
class ThemeController extends ChangeNotifier {
  /// Creates a controller.
  ///
  /// [storage] holds the saved theme and defaults to an [InMemoryThemeStorage].
  /// [defaultTheme] is the initial selection and the fallback used by
  /// [loadTheme] when nothing valid is stored. [storageKey] is the key the
  /// theme is saved under.
  ThemeController({
    ThemeStorage? storage,
    AppThemeMode defaultTheme = AppThemeMode.system,
    this.storageKey = 'app_theme_mode',
  })  : _storage = storage ?? InMemoryThemeStorage(),
        _themeMode = defaultTheme;

  final ThemeStorage _storage;
  final String storageKey;

  AppThemeMode _themeMode;

  /// The currently selected theme.
  AppThemeMode get themeMode => _themeMode;

  /// Alias of [themeMode].
  AppThemeMode get theme => _themeMode;

  /// The selected theme as a Flutter [ThemeMode] for `MaterialApp.themeMode`.
  ///
  /// * [AppThemeMode.light] gives [ThemeMode.light].
  /// * [AppThemeMode.dark] and [AppThemeMode.highContrast] give
  ///   [ThemeMode.dark].
  /// * [AppThemeMode.system] gives [ThemeMode.system], so the platform
  ///   brightness decides.
  ///
  /// [AppThemeMode.highContrast] and [AppThemeMode.dark] share a mode, so
  /// `MaterialApp` tells them apart only through the `theme`, `darkTheme` and
  /// high-contrast theme arguments it is given.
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

  /// Alias of [loadTheme] with no custom fallback.
  Future<AppThemeMode> restore() => loadTheme();

  /// Alias of [setTheme].
  Future<void> select(AppThemeMode mode) => setTheme(mode);

  bool _initialized = false;

  /// Whether [loadTheme] has finished at least once, whether or not it found a
  /// saved value.
  bool get isInitialized => _initialized;

  /// Loads the persisted theme from storage, safely falling back to
  /// [fallback] (or the constructor's defaultTheme) on missing/invalid values
  /// or storage read errors.
  ///
  /// The stored text is trimmed and compared case-insensitively. Accepted
  /// values are `light`, `dark`, `system`, and `highContrast` (also
  /// `high_contrast`). The fallback is never written back to storage.
  ///
  /// Always marks the controller as initialized and notifies listeners, even
  /// when the read fails. Returns the theme that is now selected.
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
  ///
  /// Does nothing when [mode] is already selected. Otherwise listeners are
  /// notified first, and the write to storage is started but not awaited, so
  /// the returned future can complete before the value is saved. A failed
  /// write is ignored, which means the selection can apply for the current
  /// session but not be restored on the next launch.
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
