import 'dart:async';

import 'package:flutter/material.dart';
import 'package:worksphere_app/app/router.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/core/auth/session_manager.dart';
import 'package:worksphere_app/core/theme/theme_controller.dart';
import 'package:worksphere_app/features/bookings/data/booking_sync_runtime.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final apiBaseUri = Uri.parse(
    const String.fromEnvironment(
      'WORKSPHERE_API_BASE_URL',
      defaultValue: 'https://worksphere.app',
    ),
  );
  final sessionManager = SecureSessionManager();
  final biometricGuard = BiometricUnlockGuard(
    onPermanentLockout: sessionManager.clearAfterBiometricLockout,
  );
  final bookingRuntime = await BookingSyncRuntime.open(
    baseUri: apiBaseUri,
    unlockGuard: biometricGuard,
    sessionManager: sessionManager,
  );
  final themeController = WorkSphereThemeController();
  await themeController.restore();
  final isAuthenticated = ValueNotifier<bool>(true);
  runApp(
    WorkSphereApp(
      isAuthenticated: isAuthenticated,
      bookingRuntime: bookingRuntime,
      sessionManager: sessionManager,
      themeController: themeController,
    ),
  );
}

class WorkSphereApp extends StatefulWidget {
  const WorkSphereApp({
    required this.isAuthenticated,
    required this.bookingRuntime,
    required this.sessionManager,
    required this.themeController,
    super.key,
  });

  final ValueNotifier<bool> isAuthenticated;
  final BookingSyncRuntime bookingRuntime;
  final SecureSessionManager sessionManager;
  final WorkSphereThemeController themeController;

  @override
  State<WorkSphereApp> createState() => _WorkSphereAppState();
}

class _WorkSphereAppState extends State<WorkSphereApp> {
  late final _sessionLifecycle = SessionLifecycleObserver(widget.sessionManager);

  @override
  void dispose() {
    widget.isAuthenticated.dispose();
    widget.themeController.dispose();
    unawaited(widget.bookingRuntime.dispose());
    _sessionLifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: Listenable.merge([widget.themeController, widget.isAuthenticated]),
      builder: (context, _) {
        final selectedTheme = themeDataFor(widget.themeController.theme);
        final router = AppRouter(isAuthenticated: widget.isAuthenticated.value);
        return MaterialApp(
          title: 'WorkSphere',
          theme: selectedTheme,
          darkTheme: themeDataFor(WorkSphereTheme.dark),
          themeMode: widget.themeController.materialThemeMode,
          highContrastTheme: themeDataFor(WorkSphereTheme.highContrast),
          highContrastDarkTheme: themeDataFor(WorkSphereTheme.highContrast),
          initialRoute: router.discoverRoute,
          onGenerateRoute: router.onGenerateRoute,
        );
      },
    );
  }
}
