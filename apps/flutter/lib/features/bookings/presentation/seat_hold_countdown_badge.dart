import 'dart:async';

import 'package:flutter/material.dart';

import 'my_bookings_screen.dart' show formatCountdown;

/// Live badge showing how long a seat hold remains valid.
///
/// The remaining time is derived from [expiresAt] on every tick instead of
/// being counted down, so it stays correct after the app was suspended.
class SeatHoldCountdownBadge extends StatefulWidget {
  const SeatHoldCountdownBadge({
    super.key,
    required this.expiresAt,
    this.onExpired,
    this.nowProvider = DateTime.now,
  });

  final DateTime expiresAt;

  /// Called once when a running hold reaches [expiresAt]. Not called for a
  /// hold that had already expired when it was passed in.
  final VoidCallback? onExpired;

  final DateTime Function() nowProvider;

  @override
  State<SeatHoldCountdownBadge> createState() => _SeatHoldCountdownBadgeState();
}

class _SeatHoldCountdownBadgeState extends State<SeatHoldCountdownBadge> {
  Timer? _timer;
  int _secondsLeft = 0;

  @override
  void initState() {
    super.initState();
    _update();
  }

  @override
  void didUpdateWidget(SeatHoldCountdownBadge oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.expiresAt != widget.expiresAt) {
      _update();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  /// Refreshes [_secondsLeft] and schedules the next whole-second change.
  /// No timer is left running once the hold has expired.
  void _update() {
    _timer?.cancel();
    _timer = null;

    final left = widget.expiresAt
        .difference(widget.nowProvider())
        .inMicroseconds;
    if (left <= 0) {
      _secondsLeft = 0;
      return;
    }

    const second = Duration.microsecondsPerSecond;
    _secondsLeft = (left / second).ceil();
    final untilNextSecond = left - (_secondsLeft - 1) * second;
    _timer = Timer(Duration(microseconds: untilNextSecond), _onTick);
  }

  void _onTick() {
    setState(_update);
    if (_secondsLeft == 0) {
      widget.onExpired?.call();
    }
  }

  @override
  Widget build(BuildContext context) {
    final expired = _secondsLeft == 0;
    final color = switch (_secondsLeft) {
      > 300 => Colors.green,
      >= 120 => Colors.amber,
      _ => Colors.red,
    };
    final label = expired
        ? 'Seat hold expired'
        : 'Hold expires in ${formatCountdown(Duration(seconds: _secondsLeft))}';

    return Semantics(
      container: true,
      // Only expiry is announced; announcing every second would be noise.
      liveRegion: expired,
      label: label,
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: color.shade100,
          border: Border.all(color: color.shade700),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              expired ? Icons.timer_off_outlined : Icons.timer_outlined,
              size: 16,
              color: Colors.black87,
            ),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                style: const TextStyle(
                  color: Colors.black87,
                  fontWeight: FontWeight.w600,
                  fontFeatures: [FontFeature.tabularFigures()],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
