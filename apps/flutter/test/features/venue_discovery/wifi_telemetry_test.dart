import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/domain/wifi_telemetry.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/widgets/wifi_telemetry_badge.dart';

void main() {
  group('computeJitterMs', () {
    test('returns 0 for fewer than 2 samples', () {
      expect(computeJitterMs([]), 0);
      expect(computeJitterMs([18]), 0);
    });

    test('computes mean absolute difference between consecutive samples', () {
      expect(computeJitterMs([10, 20, 14]), closeTo(8.0, 0.001));
    });
  });

  group('WifiSpeedCheckRunner', () {
    test('aggregates latency samples, jitter, and throughput', () async {
      final samples = <double>[12, 22, 16];
      var index = 0;
      final runner = WifiSpeedCheckRunner(
        measureLatencyMs: () async => samples[index++],
        measureThroughput: () async => (downloadMbps: 142.5, uploadMbps: 68.0),
      );

      final result = await runner.runCheck(pingSamples: 3);
      expect(result.downloadMbps, 142.5);
      expect(result.uploadMbps, 68.0);
      expect(result.pingLatencyMs, closeTo(16.666, 0.01));
      expect(result.jitterMs, closeTo(8.0, 0.01));
      expect(result.jitterQuality, JitterQuality.low);
    });
  });

  testWidgets('WifiTelemetryBadge displays metrics and triggers speed check', (tester) async {
    final runner = WifiSpeedCheckRunner(
      measureLatencyMs: () async => 25,
      measureThroughput: () async => (downloadMbps: 200.0, uploadMbps: 95.0),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: WifiTelemetryBadge(
            initialTelemetry: const WifiTelemetry(
              downloadMbps: 50.0,
              uploadMbps: 20.0,
              pingLatencyMs: 40,
              jitterMs: 15,
            ),
            runner: runner,
          ),
        ),
      ),
    );

    expect(find.text('↓ 50.0 Mbps'), findsOneWidget);
    expect(find.text('↑ 20.0 Mbps'), findsOneWidget);
    expect(find.text('Ping 40 ms'), findsOneWidget);
    expect(find.text('Moderate Jitter (15.0 ms)'), findsOneWidget);

    await tester.tap(find.text('Run Speed Check'));
    await tester.pumpAndSettle();

    expect(find.text('↓ 200.0 Mbps'), findsOneWidget);
    expect(find.text('↑ 95.0 Mbps'), findsOneWidget);
    expect(find.text('Ping 25 ms'), findsOneWidget);
    expect(find.text('Low Jitter (0.0 ms)'), findsOneWidget);
  });
}
