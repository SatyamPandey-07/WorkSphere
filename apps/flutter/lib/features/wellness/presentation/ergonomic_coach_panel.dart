import 'dart:async';

import 'package:flutter/material.dart';
import '../domain/ergonomic_coach.dart';

class ErgonomicCoachPanel extends StatefulWidget {
  const ErgonomicCoachPanel({
    super.key,
    this.initialIntervals = const ErgonomicIntervals(),
    this.onBreakDue,
  });

  final ErgonomicIntervals initialIntervals;
  final ValueChanged<BreakType>? onBreakDue;

  @override
  State<ErgonomicCoachPanel> createState() => _ErgonomicCoachPanelState();
}

class _ErgonomicCoachPanelState extends State<ErgonomicCoachPanel> {
  late ErgonomicCoachState _state;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _state = ErgonomicCoachState.initial(intervals: widget.initialIntervals);
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _startTimer() {
    _timer?.cancel();
    setState(() {
      _state = _state.start();
    });
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      final next = _state.tick(1);
      setState(() {
        _state = next;
      });
      if (next.status == CoachSessionStatus.breakDue && next.activeBreak != null) {
        _timer?.cancel();
        widget.onBreakDue?.call(next.activeBreak!);
      }
    });
  }

  void _pauseTimer() {
    _timer?.cancel();
    setState(() {
      _state = _state.pause();
    });
  }

  void _resetTimer() {
    _timer?.cancel();
    setState(() {
      _state = _state.reset();
    });
  }

  void _acknowledgeBreak() {
    setState(() {
      _state = _state.acknowledgeBreak();
    });
    _startTimer();
  }

  void _setInterval(BreakType type, int minutes) {
    final nextIntervals = switch (type) {
      BreakType.posture => _state.intervals.copyWith(postureMinutes: minutes),
      BreakType.hydration => _state.intervals.copyWith(hydrationMinutes: minutes),
      BreakType.eyeBreak => _state.intervals.copyWith(eyeBreakMinutes: minutes),
    };
    _timer?.cancel();
    setState(() {
      _state = _state.updateIntervals(nextIntervals);
    });
  }

  String _formatSeconds(int totalSeconds) {
    final mins = (totalSeconds ~/ 60).toString().padLeft(2, '0');
    final secs = (totalSeconds % 60).toString().padLeft(2, '0');
    return '$mins:$secs';
  }

  @override
  Widget build(BuildContext context) {
    final activeBreak = _state.activeBreak;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'Ergonomic & Wellness Coach',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 12),
            if (_state.status == CoachSessionStatus.breakDue && activeBreak != null) ...[
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Colors.amber.shade100,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${activeBreak.label} Due',
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                    const SizedBox(height: 4),
                    Text(activeBreak.tip),
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: _acknowledgeBreak,
                      child: const Text('Done & Resume'),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
            ],
            ...BreakType.values.map((type) {
              final remaining = _state.remainingSecondsByType[type] ?? 0;
              return ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(type.label),
                subtitle: Text('Next in ${_formatSeconds(remaining)}'),
                trailing: DropdownButton<int>(
                  value: _state.intervals.minutesFor(type),
                  items: const [15, 20, 30, 45, 60]
                      .map(
                        (m) => DropdownMenuItem(value: m, child: Text('$m min')),
                      )
                      .toList(),
                  onChanged: (value) {
                    if (value != null) _setInterval(type, value);
                  },
                ),
              );
            }),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              children: [
                if (_state.status == CoachSessionStatus.running)
                  FilledButton.icon(
                    onPressed: _pauseTimer,
                    icon: const Icon(Icons.pause),
                    label: const Text('Pause'),
                  )
                else
                  FilledButton.icon(
                    onPressed: _startTimer,
                    icon: const Icon(Icons.play_arrow),
                    label: const Text('Start'),
                  ),
                OutlinedButton.icon(
                  onPressed: _resetTimer,
                  icon: const Icon(Icons.refresh),
                  label: const Text('Reset'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
