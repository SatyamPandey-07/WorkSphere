import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/wellness/domain/ergonomic_coach.dart';

void main() {
  group('ErgonomicCoachState', () {
    test('initializes countdowns from configured intervals', () {
      final state = ErgonomicCoachState.initial(
        intervals: const ErgonomicIntervals(
          postureMinutes: 30,
          hydrationMinutes: 45,
          eyeBreakMinutes: 20,
        ),
      );

      expect(state.status, CoachSessionStatus.idle);
      expect(state.remainingSecondsByType[BreakType.posture], 1800);
      expect(state.remainingSecondsByType[BreakType.hydration], 2700);
      expect(state.remainingSecondsByType[BreakType.eyeBreak], 1200);
    });

    test('transitions idle -> running -> paused -> running', () {
      var state = ErgonomicCoachState.initial();
      state = state.start();
      expect(state.status, CoachSessionStatus.running);

      state = state.pause();
      expect(state.status, CoachSessionStatus.paused);

      // Tick while paused should not decrement
      final pausedTick = state.tick(60);
      expect(
        pausedTick.remainingSecondsByType[BreakType.eyeBreak],
        state.remainingSecondsByType[BreakType.eyeBreak],
      );

      state = state.start();
      expect(state.status, CoachSessionStatus.running);
    });

    test('triggers breakDue when shortest interval hits zero and resets on acknowledge', () {
      var state = ErgonomicCoachState.initial(
        intervals: const ErgonomicIntervals(
          postureMinutes: 30,
          hydrationMinutes: 45,
          eyeBreakMinutes: 1,
        ),
      ).start();

      state = state.tick(60);
      expect(state.status, CoachSessionStatus.breakDue);
      expect(state.activeBreak, BreakType.eyeBreak);
      expect(state.remainingSecondsByType[BreakType.eyeBreak], 0);

      state = state.acknowledgeBreak();
      expect(state.status, CoachSessionStatus.running);
      expect(state.activeBreak, isNull);
      expect(state.remainingSecondsByType[BreakType.eyeBreak], 60);
    });

    test('updateIntervals resets state with new durations', () {
      final state = ErgonomicCoachState.initial().start().tick(120);
      final updated = state.updateIntervals(
        const ErgonomicIntervals(postureMinutes: 15, hydrationMinutes: 30, eyeBreakMinutes: 15),
      );

      expect(updated.status, CoachSessionStatus.idle);
      expect(updated.remainingSecondsByType[BreakType.posture], 900);
      expect(updated.remainingSecondsByType[BreakType.hydration], 1800);
      expect(updated.remainingSecondsByType[BreakType.eyeBreak], 900);
    });
  });
}
