import 'package:flutter/material.dart';
import '../../domain/wifi_telemetry.dart';

class WifiTelemetryBadge extends StatefulWidget {
  const WifiTelemetryBadge({
    super.key,
    required this.initialTelemetry,
    this.runner,
    this.onTelemetryUpdated,
  });

  final WifiTelemetry initialTelemetry;
  final WifiSpeedCheckRunner? runner;
  final ValueChanged<WifiTelemetry>? onTelemetryUpdated;

  @override
  State<WifiTelemetryBadge> createState() => _WifiTelemetryBadgeState();
}

class _WifiTelemetryBadgeState extends State<WifiTelemetryBadge> {
  late WifiTelemetry _telemetry;
  bool _checking = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _telemetry = widget.initialTelemetry;
  }

  Future<void> _triggerCheck() async {
    final runner = widget.runner;
    if (runner == null || _checking) return;

    setState(() {
      _checking = true;
      _error = null;
    });

    try {
      final updated = await runner.runCheck();
      if (!mounted) return;
      setState(() {
        _telemetry = updated;
      });
      widget.onTelemetryUpdated?.call(updated);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Speed check failed';
      });
    } finally {
      if (mounted) {
        setState(() {
          _checking = false;
        });
      }
    }
  }

  Color _jitterColor(JitterQuality quality) {
    switch (quality) {
      case JitterQuality.low:
        return Colors.green;
      case JitterQuality.moderate:
        return Colors.orange;
      case JitterQuality.high:
        return Colors.red;
    }
  }

  @override
  Widget build(BuildContext context) {
    final color = _jitterColor(_telemetry.jitterQuality);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Wrap(
              spacing: 12,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text('↓ ${_telemetry.downloadMbps.toStringAsFixed(1)} Mbps'),
                Text('↑ ${_telemetry.uploadMbps.toStringAsFixed(1)} Mbps'),
                Text('Ping ${_telemetry.pingLatencyMs.toStringAsFixed(0)} ms'),
                Chip(
                  avatar: Icon(Icons.network_check, size: 16, color: color),
                  label: Text(
                    '${_telemetry.jitterLabel} (${_telemetry.jitterMs.toStringAsFixed(1)} ms)',
                  ),
                ),
              ],
            ),
            if (widget.runner != null) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: _checking ? null : _triggerCheck,
                icon: _checking
                    ? const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.speed, size: 18),
                label: Text(_checking ? 'Checking...' : 'Run Speed Check'),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 6),
              Text(_error!, style: const TextStyle(color: Colors.red)),
            ],
          ],
        ),
      ),
    );
  }
}
