import { describe, expect, it } from 'vitest';
import {
  bestLiftFor, describeSets, detectPRs, exerciseFromSets, exerciseSets, exerciseVolume, liftHistory, topSet, weeklyVolumeSeries, workoutVolume,
  type Workout,
} from './fitness';

const pyramid = exerciseFromSets('Bench Press', [
  { reps: 10, weight: 60 },
  { reps: 8, weight: 70 },
  { reps: 5, weight: 80 },
]);
const wk = (date: string, ...exercises: Workout['exercises']): Workout => ({ id: date, title: 'Push', date, exercises });

describe('sets with different weights', () => {
  it('keeps every set and summarises on the top set', () => {
    expect(pyramid.sets).toBe(3);
    expect(pyramid.setLog).toHaveLength(3);
    expect(pyramid.weight).toBe(80);
    expect(pyramid.reps).toBe(5);
  });

  it('volume is the sum of each set, not sets x reps x one weight', () => {
    expect(exerciseVolume(pyramid)).toBe(10 * 60 + 8 * 70 + 5 * 80);
    expect(workoutVolume(wk('2026-12-01', pyramid))).toBe(1560);
  });

  it('an older entry without a set log still means identical sets', () => {
    const old = { name: 'Squat', sets: 3, reps: 5, weight: 100 };
    expect(exerciseSets(old)).toEqual([{ reps: 5, weight: 100 }, { reps: 5, weight: 100 }, { reps: 5, weight: 100 }]);
    expect(exerciseVolume(old)).toBe(1500);
    expect(topSet(old)).toEqual({ reps: 5, weight: 100 });
  });

  it('drops empty sets, and bodyweight work has no top set', () => {
    const ex = exerciseFromSets('Pull-up', [{ reps: 8, weight: 0 }, { reps: 0, weight: 0 }, { reps: 6, weight: 0 }]);
    expect(ex.sets).toBe(2);
    expect(topSet(ex)).toBeNull();
    expect(exerciseVolume(ex)).toBe(0);
  });

  it('the top set is the best estimated one-rep max, not just the heaviest or the last', () => {
    const ex = exerciseFromSets('Row', [{ reps: 12, weight: 60 }, { reps: 1, weight: 61 }]);
    expect(topSet(ex)).toEqual({ reps: 12, weight: 60 });
  });

  it('personal records and best lift read the top set', () => {
    const history = [wk('2026-11-01', exerciseFromSets('Bench Press', [{ reps: 5, weight: 70 }]))];
    expect(bestLiftFor(history, 'bench press')?.weight).toBe(70);
    const prs = detectPRs(history, wk('2026-12-01', pyramid));
    expect(prs).toEqual([{ name: 'Bench Press', weight: 80, reps: 5 }]);
    expect(detectPRs([wk('2026-11-01', pyramid)], wk('2026-12-01', exerciseFromSets('Bench Press', [{ reps: 5, weight: 60 }])))).toEqual([]);
  });

  it('lift history charts the top set of each session, newest first', () => {
    const lifts = liftHistory([wk('2026-11-01', exerciseFromSets('Bench Press', [{ reps: 5, weight: 70 }])), wk('2026-12-01', pyramid)]);
    const points = lifts.get('bench press')!.points;
    expect(points.map(p => p.weight)).toEqual([80, 70]);
    expect(points[0].sets).toBe(3);
  });

  it('describes uniform sets compactly and varied sets one by one', () => {
    expect(describeSets({ name: 'Squat', sets: 3, reps: 5, weight: 100 })).toBe('3 × 5 @ 100 kg');
    expect(describeSets({ name: 'Plank', sets: 2, reps: 30, weight: 0 })).toBe('2 × 30');
    expect(describeSets(pyramid)).toBe('60×10 · 70×8 · 80×5 kg');
    expect(describeSets(exerciseFromSets('Pull-up', [{ reps: 8, weight: 0 }, { reps: 6, weight: 0 }]))).toBe('8 · 6 reps');
  });

  it('weekly series: Monday weeks, oldest first, empty weeks are zeros', () => {
    // Wed 2 Dec 2026; this week starts Mon 30 Nov.
    const now = new Date(2026, 11, 2, 12, 0, 0);
    const series = weeklyVolumeSeries([
      wk(new Date(2026, 11, 1, 9, 0).toISOString(), pyramid),               // this week
      wk(new Date(2026, 10, 29, 23, 30).toISOString(), pyramid),            // Sun 29 Nov: last week
      wk(new Date(2026, 10, 10, 9, 0).toISOString(), { name: 'Squat', sets: 2, reps: 5, weight: 100 }),
    ], 4, now);
    expect(series.map(p => p.weekStart)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(series.map(p => p.workouts)).toEqual([1, 0, 1, 1]);
    expect(series[0].volume).toBe(1000);
    expect(series[3].volume).toBe(1560);
  });

  it('a workout older than the window is ignored', () => {
    const series = weeklyVolumeSeries([wk(new Date(2026, 0, 5).toISOString(), pyramid)], 4, new Date(2026, 11, 2));
    expect(series.every(p => p.workouts === 0)).toBe(true);
  });
});
