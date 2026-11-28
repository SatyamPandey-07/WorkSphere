import 'dart:async';

import 'package:flutter/material.dart';
import 'package:worksphere_app/app/router.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/core/auth/session_manager.dart';
import 'package:worksphere_app/features/bookings/data/booking_sync_runtime.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final apiBaseUri = Uri.parse(
    const String.fromEnvironment(
      'WORKSPHERE_API_BASE_URL',
      defaultValue: 'https://worksphere.app',
    ),
  );
  final biometricGuard = BiometricUnlockGuard();
  final sessionManager = SecureSessionManager();
  final bookingRuntime = await BookingSyncRuntime.open(
    baseUri: apiBaseUri,
    unlockGuard: biometricGuard,
    sessionManager: sessionManager,
  );
  final isAuthenticated = ValueNotifier<bool>(true);
  runApp(
    WorkSphereApp(
      isAuthenticated: isAuthenticated,
      bookingRuntime: bookingRuntime,
      sessionManager: sessionManager,
    ),
  );
}

class WorkSphereApp extends StatefulWidget {
  const WorkSphereApp({
    required this.isAuthenticated,
    required this.bookingRuntime,
    required this.sessionManager,
    super.key,
  });

  final ValueNotifier<bool> isAuthenticated;
  final BookingSyncRuntime bookingRuntime;
  final SecureSessionManager sessionManager;

  @override
  State<WorkSphereApp> createState() => _WorkSphereAppState();
}

class _WorkSphereAppState extends State<WorkSphereApp> {
  late final _router = createAppRouter(
    isAuthenticated: widget.isAuthenticated,
    bookingSyncWorker: widget.bookingRuntime.worker,
  );
  late final _sessionLifecycle = SessionLifecycleObserver(widget.sessionManager);

  @override
  void dispose() {
    _router.dispose();
    widget.isAuthenticated.dispose();
    unawaited(widget.bookingRuntime.dispose());
    _sessionLifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: 'WorkSphere',
      theme: ThemeData(colorSchemeSeed: Colors.indigo, useMaterial3: true),
      routerConfig: _router,
    );
  }
}
