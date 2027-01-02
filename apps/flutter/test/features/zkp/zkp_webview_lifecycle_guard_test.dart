import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/zkp/zkp_webview_lifecycle_guard.dart';

void main() {
  test('posts abort script, resets controller, and runs teardown in order', () async {
    final calls = <String>[];
    String? executedScript;

    final guard = ZkpWebViewLifecycleGuard(
      runJavaScript: (script) async {
        calls.add('js');
        executedScript = script;
      },
      stopAndResetController: () async {
        calls.add('reset');
      },
      disposeController: () async {
        calls.add('dispose');
      },
    );

    expect(guard.isDisposed, isFalse);
    await guard.abortAndTeardown();

    expect(guard.isDisposed, isTrue);
    expect(calls, ['js', 'reset', 'dispose']);
    expect(executedScript, contains('ZKP_ABORT'));
    expect(executedScript, contains('terminate'));
  });

  test('is idempotent when called multiple times', () async {
    var jsCalls = 0;
    var resetCalls = 0;

    final guard = ZkpWebViewLifecycleGuard(
      runJavaScript: (_) async => jsCalls++,
      stopAndResetController: () async => resetCalls++,
    );

    await guard.abortAndTeardown();
    await guard.abortAndTeardown();

    expect(jsCalls, 1);
    expect(resetCalls, 1);
  });

  test('still runs reset and dispose if posting abort script throws', () async {
    var resetCalled = false;
    var disposeCalled = false;

    final guard = ZkpWebViewLifecycleGuard(
      runJavaScript: (_) async => throw Exception('WebView detached'),
      stopAndResetController: () async => resetCalled = true,
      disposeController: () async => disposeCalled = true,
    );

    await guard.abortAndTeardown();

    expect(guard.isDisposed, isTrue);
    expect(resetCalled, isTrue);
    expect(disposeCalled, isTrue);
  });
}
