import 'dart:async';

enum JitterQuality { low, moderate, high }

class WifiTelemetry {
  const WifiTelemetry({
    required this.downloadMbps,
    required this.uploadMbps,
    required this.pingLatencyMs,
    required this.jitterMs,
    this.measuredAt,
  });

  final double downloadMbps;
  final double uploadMbps;
  final double pingLatencyMs;
  final double jitterMs;
  final DateTime? measuredAt;

  JitterQuality get jitterQuality {
    if (jitterMs <= 10) return JitterQuality.low;
    if (jitterMs <= 30) return JitterQuality.moderate;
    return JitterQuality.high;
  }

  String get jitterLabel {
    switch (jitterQuality) {
      case JitterQuality.low:
        return 'Low Jitter';
      case JitterQuality.moderate:
        return 'Moderate Jitter';
      case JitterQuality.high:
        return 'High Jitter';
    }
  }

  factory WifiTelemetry.fromJson(Map<String, dynamic> json) {
    return WifiTelemetry(
      downloadMbps: (json['downloadMbps'] ?? json['download_mbps'] ?? 0).toDouble(),
      uploadMbps: (json['uploadMbps'] ?? json['upload_mbps'] ?? 0).toDouble(),
      pingLatencyMs: (json['pingLatencyMs'] ?? json['ping_ms'] ?? 0).toDouble(),
      jitterMs: (json['jitterMs'] ?? json['jitter_ms'] ?? 0).toDouble(),
      measuredAt: json['measuredAt'] != null
          ? DateTime.tryParse(json['measuredAt'].toString())
          : null,
    );
  }
}

/// Computes average absolute jitter (ms) across consecutive latency samples.
double computeJitterMs(List<double> samplesMs) {
  if (samplesMs.length < 2) return 0;
  double totalDiff = 0;
  for (var i = 1; i < samplesMs.length; i++) {
    totalDiff += (samplesMs[i] - samplesMs[i - 1]).abs();
  }
  return totalDiff / (samplesMs.length - 1);
}

/// Lightweight client-side speed & latency probe runner.
class WifiSpeedCheckRunner {
  WifiSpeedCheckRunner({
    Future<double> Function()? measureLatencyMs,
    Future<({double downloadMbps, double uploadMbps})> Function()? measureThroughput,
  })  : _measureLatencyMs = measureLatencyMs ?? _defaultLatencyProbe,
        _measureThroughput = measureThroughput ?? _defaultThroughputProbe;

  final Future<double> Function() _measureLatencyMs;
  final Future<({double downloadMbps, double uploadMbps})> Function() _measureThroughput;

  Future<WifiTelemetry> runCheck({int pingSamples = 3}) async {
    final samples = <double>[];
    for (var i = 0; i < pingSamples; i++) {
      samples.add(await _measureLatencyMs());
    }
    final avgLatency = samples.isEmpty
        ? 0.0
        : samples.reduce((a, b) => a + b) / samples.length;
    final jitter = computeJitterMs(samples);
    final throughput = await _measureThroughput();

    return WifiTelemetry(
      downloadMbps: throughput.downloadMbps,
      uploadMbps: throughput.uploadMbps,
      pingLatencyMs: avgLatency,
      jitterMs: jitter,
      measuredAt: DateTime.now(),
    );
  }

  static Future<double> _defaultLatencyProbe() async {
    final sw = Stopwatch()..start();
    await Future<void>.delayed(const Duration(milliseconds: 1));
    sw.stop();
    return sw.elapsedMicroseconds / 1000.0;
  }

  static Future<({double downloadMbps, double uploadMbps})> _defaultThroughputProbe() async {
    // Wire to /api/network endpoint in the repository service layer.
    return (downloadMbps: 0.0, uploadMbps: 0.0);
  }
}
