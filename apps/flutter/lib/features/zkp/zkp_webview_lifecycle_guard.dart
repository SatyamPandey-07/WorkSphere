import 'dart:async';

/// Coordinates clean shutdown of the SnarkJS WebView worker when the
/// student ZKP verification screen is disposed or abandoned mid-proof.
class ZkpWebViewLifecycleGuard {
  ZkpWebViewLifecycleGuard({
    required Future<void> Function(String script) runJavaScript,
    required Future<void> Function() stopAndResetController,
    Future<void> Function()? disposeController,
  })  : _runJavaScript = runJavaScript,
        _stopAndResetController = stopAndResetController,
        _disposeController = disposeController;

  final Future<void> Function(String script) _runJavaScript;
  final Future<void> Function() _stopAndResetController;
  final Future<void> Function()? _disposeController;

  bool _disposed = false;

  bool get isDisposed => _disposed;

  /// JavaScript payload posted into the WebView to abort any active SnarkJS proof worker.
  static const String abortWorkerScript = '''
(function () {
  try {
    if (window.__zkpAbortController && typeof window.__zkpAbortController.abort === 'function') {
      window.__zkpAbortController.abort();
    }
    if (window.__zkpWorker && typeof window.__zkpWorker.terminate === 'function') {
      window.__zkpWorker.terminate();
      window.__zkpWorker = null;
    }
    window.postMessage({ type: 'ZKP_ABORT', source: 'flutter' }, '*');
  } catch (_) {}
})();
''';

  /// Posts the abort signal, resets the WebView controller, and runs optional teardown.
  /// Safe to call multiple times; subsequent calls are no-ops.
  Future<void> abortAndTeardown() async {
    if (_disposed) return;
    _disposed = true;

    try {
      await _runJavaScript(abortWorkerScript);
    } catch (_) {
      // Controller may already be detached from the platform view.
    }

    try {
      await _stopAndResetController();
    } catch (_) {
      // Ignore shutdown errors on already-disposed views.
    }

    if (_disposeController != null) {
      try {
        await _disposeController!();
      } catch (_) {}
    }
  }
}
