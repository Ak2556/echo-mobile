import { describe, expect, it } from 'vitest';
import {
  bestLiftFor, describeSets, detectPRs, exerciseDistanceKm, exerciseDurationSec, exerciseFromSets, exerciseVolume,
  formatDuration, isTimedSet, liftHistory, topSet, workoutDurationSec, workoutVolume, type Workout,
} from './fitness';
import { EXERCISE_CATALOG, catalogExercise, isTimedExercise } from './exerciseLibrary';

// A tester on an iPhone logged a Treadmill Run and was asked for KG and REPS. A run, a ride and a plank are
// done against a clock: they take minutes (and, for cardio, kilometres), never weight and reps.

const run = (minutes: number, km?: number) => ({ reps: 0, weight: 0, durationSec: Math.round(minutes * 60), ...(km ? { distanceKm: km } : {}) });
const wk = (date: string, ...exercises: Workout['exercises']): Workout => ({ id: date, title: 'Cardio', date, exercises });

describe('which exercises are timed', () => {
  it('the screenshot case: a treadmill run is timed', () => {
    expect(isTimedExercise('Treadmill Run')).toBe(true);
    expect(catalogExercise('Treadmill Run')?.muscle).toBe('Cardio');
  });

  it('ignores case and spacing, and a plank counts', () => {
    expect(isTimedExercise('  treadmill RUN ')).toBe(true);
    expect(isTimedExercise('Plank')).toBe(true);
    expect(isTimedExercise('Side Plank')).toBe(true);
  });

  it('exercises counted in reps stay in reps, even under Cardio', () => {
    for (const name of ['Burpee', 'Jumping Jack', 'Box Jump', 'Mountain Climber', 'Bench Press', 'Push-up']) {
      expect(isTimedExercise(name), name).toBe(false);
    }
  });

  it('a name that is not in the catalog is not timed, and an empty one is not', () => {
    expect(isTimedExercise('My own thing')).toBe(false);
    expect(isTimedExercise('')).toBe(false);
    expect(catalogExercise('My own thing')).toBeUndefined();
  });

  it('is exactly this list, so a typo in the set cannot silently drop one', () => {
    const timed = EXERCISE_CATALOG.filter(e => e.timed).map(e => e.name).sort();
    expect(timed).toEqual([
      'Battle Ropes', 'Cycling', 'Elliptical', 'Incline Walk', 'Jump Rope', 'Plank', 'Rowing Machine',
      'Side Plank', 'Sprint Intervals', 'Stair Climber', 'Treadmill Run',
    ]);
  });
});

describe('a timed exercise is logged as time', () => {
  it('keeps the duration, has no reps or weight, and is marked timed', () => {
    const ex = exerciseFromSets('Treadmill Run', [run(30, 5.2)]);
    expect(ex).toEqual({
      name: 'Treadmill Run', sets: 1, reps: 0, weight: 0, timed: true,
      setLog: [{ reps: 0, weight: 0, durationSec: 1800, distanceKm: 5.2 }],
    });
    expect(isTimedSet(ex.setLog![0])).toBe(true);
  });

  it('a set with no time on the clock is dropped, as an empty set of reps is', () => {
    const ex = exerciseFromSets('Cycling', [run(20), run(0)]);
    expect(ex.sets).toBe(1);
    expect(exerciseFromSets('Cycling', [run(0)]).sets).toBe(0);
  });

  it('a strength exercise is unchanged: no timed flag', () => {
    const ex = exerciseFromSets('Squat', [{ reps: 5, weight: 100 }]);
    expect(ex.timed).toBeUndefined();
    expect(ex).toEqual({ name: 'Squat', sets: 1, reps: 5, weight: 100, setLog: [{ reps: 5, weight: 100 }] });
  });

  it('totals the time and the distance', () => {
    const ex = exerciseFromSets('Rowing Machine', [run(10, 2), run(5, 1.1)]);
    expect(exerciseDurationSec(ex)).toBe(900);
    expect(exerciseDistanceKm(ex)).toBeCloseTo(3.1);
    expect(workoutDurationSec(wk('2026-12-01', ex, exerciseFromSets('Squat', [{ reps: 5, weight: 100 }])))).toBe(900);
  });
});

describe('what a timed exercise shows', () => {
  it('formats a duration', () => {
    expect(formatDuration(0)).toBe('0 s');
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(720)).toBe('12 min');
    expect(formatDuration(750)).toBe('12.5 min');
    expect(formatDuration(3900)).toBe('1 h 05 min');
    expect(formatDuration(-5)).toBe('0 s');
  });

  it('describes one block, repeats, different blocks, and distance', () => {
    expect(describeSets(exerciseFromSets('Treadmill Run', [run(30)]))).toBe('30 min');
    expect(describeSets(exerciseFromSets('Treadmill Run', [run(30, 5.2)]))).toBe('30 min · 5.2 km');
    expect(describeSets(exerciseFromSets('Plank', [run(1), run(1), run(1)]))).toBe('3 × 1 min');
    expect(describeSets(exerciseFromSets('Cycling', [run(20), run(10)]))).toBe('20 min + 10 min');
  });

  it('an older strength entry still reads as sets × reps', () => {
    expect(describeSets({ name: 'Squat', sets: 3, reps: 5, weight: 100 })).toBe('3 × 5 @ 100 kg');
  });
});

describe('time does not leak into the strength numbers', () => {
  const ex = exerciseFromSets('Treadmill Run', [run(30, 5)]);

  it('adds no volume, and has no top set to chart', () => {
    expect(exerciseVolume(ex)).toBe(0);
    expect(workoutVolume(wk('2026-12-01', ex))).toBe(0);
    expect(topSet(ex)).toBeNull();
  });

  it('is not a lift: no history line, no best, no personal record', () => {
    const history = [wk('2026-11-01', exerciseFromSets('Treadmill Run', [run(20)]))];
    const next = wk('2026-12-01', ex);
    expect(liftHistory([...history, next]).size).toBe(0);
    expect(bestLiftFor(history, 'Treadmill Run')).toBeNull();
    expect(detectPRs(history, next)).toEqual([]);
  });
});
