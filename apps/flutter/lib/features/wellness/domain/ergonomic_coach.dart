enum BreakType {
  posture('Posture Check', 'Relax your shoulders and sit upright.'),
  hydration('Hydration Break', 'Take a few sips of water.'),
  eyeBreak('Eye Break (20-20-20)', 'Look 20 feet away for 20 seconds.');

  const BreakType(this.label, this.tip);
  final String label;
  final String tip;
}

enum CoachSessionStatus { idle, running, paused, breakDue }

class ErgonomicIntervals {
  const ErgonomicIntervals({
    this.postureMinutes = 30,
    this.hydrationMinutes = 45,
    this.eyeBreakMinutes = 20,
  });

  final int postureMinutes;
  final int hydrationMinutes;
  final int eyeBreakMinutes;

  int minutesFor(BreakType type) {
    switch (type) {
      case BreakType.posture:
        return postureMinutes;
      case BreakType.hydration:
        return hydrationMinutes;
      case BreakType.eyeBreak:
        return eyeBreakMinutes;
    }
  }

  ErgonomicIntervals copyWith({
    int? postureMinutes,
    int? hydrationMinutes,
    int? eyeBreakMinutes,
  }) {
    return ErgonomicIntervals(
      postureMinutes: postureMinutes ?? this.postureMinutes,
      hydrationMinutes: hydrationMinutes ?? this.hydrationMinutes,
      eyeBreakMinutes: eyeBreakMinutes ?? this.eyeBreakMinutes,
    );
  }
}

class ErgonomicCoachState {
  const ErgonomicCoachState({
    required this.status,
    required this.intervals,
    required this.remainingSecondsByType,
    this.activeBreak,
  });

  final CoachSessionStatus status;
  final ErgonomicIntervals intervals;
  final Map<BreakType, int> remainingSecondsByType;
  final BreakType? activeBreak;

  factory ErgonomicCoachState.initial({
    ErgonomicIntervals intervals = const ErgonomicIntervals(),
  }) {
    return ErgonomicCoachState(
      status: CoachSessionStatus.idle,
      intervals: intervals,
      remainingSecondsByType: {
        for (final type in BreakType.values)
          type: intervals.minutesFor(type) * 60,
      },
    );
  }

  ErgonomicCoachState start() {
    if (status == CoachSessionStatus.running) return this;
    return ErgonomicCoachState(
      status: CoachSessionStatus.running,
      intervals: intervals,
      remainingSecondsByType: remainingSecondsByType,
      activeBreak: null,
    );
  }

  ErgonomicCoachState pause() {
    if (status != CoachSessionStatus.running) return this;
    return ErgonomicCoachState(
      status: CoachSessionStatus.paused,
      intervals: intervals,
      remainingSecondsByType: remainingSecondsByType,
      activeBreak: activeBreak,
    );
  }

  ErgonomicCoachState reset() {
    return ErgonomicCoachState.initial(intervals: intervals);
  }

  ErgonomicCoachState updateIntervals(ErgonomicIntervals nextIntervals) {
    return ErgonomicCoachState.initial(intervals: nextIntervals);
  }

  /// Advances active timers by [seconds] and transitions to [CoachSessionStatus.breakDue]
  /// if any configured interval reaches zero.
  ErgonomicCoachState tick([int seconds = 1]) {
    if (status != CoachSessionStatus.running || seconds <= 0) return this;

    final nextRemaining = Map<BreakType, int>.from(remainingSecondsByType);
    BreakType? dueBreak;

    for (final type in BreakType.values) {
      final updated = (nextRemaining[type] ?? 0) - seconds;
      if (updated <= 0 && dueBreak == null) {
        dueBreak = type;
        nextRemaining[type] = 0;
      } else {
        nextRemaining[type] = updated < 0 ? 0 : updated;
      }
    }

    if (dueBreak != null) {
      return ErgonomicCoachState(
        status: CoachSessionStatus.breakDue,
        intervals: intervals,
        remainingSecondsByType: nextRemaining,
        activeBreak: dueBreak,
      );
    }

    return ErgonomicCoachState(
      status: CoachSessionStatus.running,
      intervals: intervals,
      remainingSecondsByType: nextRemaining,
    );
  }

  /// Acknowledges the active break, resets its countdown, and resumes running.
  ErgonomicCoachState acknowledgeBreak() {
    if (activeBreak == null) return this;
    final nextRemaining = Map<BreakType, int>.from(remainingSecondsByType);
    nextRemaining[activeBreak!] = intervals.minutesFor(activeBreak!) * 60;
    return ErgonomicCoachState(
      status: CoachSessionStatus.running,
      intervals: intervals,
      remainingSecondsByType: nextRemaining,
    );
  }
}
