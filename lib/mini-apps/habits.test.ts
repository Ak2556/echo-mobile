import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./miniAppSync', () => ({ pullMiniAppIfNewer: vi.fn(), pushMiniApp: vi.fn() }));
vi.mock('./habitsRemote', () => ({ pushHabitsStructured: vi.fn() }));
vi.mock('../retention/milestones', () => ({ celebrateHabitMilestones: vi.fn() }));

import {
  bestHabitStreak, completionRate, getHabitStreak, isWeeklyGoalHabit, reminderWeekdays,
  thisWeekCount, todayStr, weekStartKey, weeklyStreak, withCompletion, type Habit,
} from './habits';
import { shiftDayKey } from '../core/localDate';

const habit = (over: Partial<Habit> = {}): Habit => ({
  id: 'h', name: 'Run', marker: 'RN', color: '#C65F3F', completedDates: [], createdAt: '2020-01-01T00:00:00.000Z', ...over,
});
const ago = (n: number) => shiftDayKey(todayStr(), -n);

describe('weekly-goal habits count weeks', () => {
  it('detects them: a goal under 7 and no fixed weekdays', () => {
    expect(isWeeklyGoalHabit(habit({ weeklyGoal: 3 }))).toBe(true);
    expect(isWeeklyGoalHabit(habit({ weeklyGoal: 3, scheduledDays: [1, 3, 5] }))).toBe(false);
    expect(isWeeklyGoalHabit(habit({}))).toBe(false);
    expect(isWeeklyGoalHabit(habit({ weeklyGoal: 7 }))).toBe(false);
  });

  it('a habit on target every week has a streak, not 0', () => {
    const thisMon = weekStartKey(todayStr());
    const dates: string[] = [];
    for (const w of [14, 7]) {
      const mon = shiftDayKey(thisMon, -w);
      dates.push(mon, shiftDayKey(mon, 2), shiftDayKey(mon, 4)); // 3 in each of the two previous weeks
    }
    const h = habit({ weeklyGoal: 3, completedDates: dates });
    expect(getHabitStreak(h)).toBe(2);
    expect(bestHabitStreak(h)).toBe(2);
    // The old day-by-day count read 0 for this.
  });

  it('the current week counts once met and does not break the run while pending', () => {
    const thisMon = weekStartKey(todayStr());
    const prev = shiftDayKey(thisMon, -7);
    const h = habit({ weeklyGoal: 2, completedDates: [prev, shiftDayKey(prev, 1)] });
    expect(weeklyStreak(h).current).toBe(1);
  });

  it('a missed week ends the run', () => {
    const thisMon = weekStartKey(todayStr());
    const old = shiftDayKey(thisMon, -21);
    const h = habit({ weeklyGoal: 2, completedDates: [old, shiftDayKey(old, 1)] });
    expect(weeklyStreak(h).current).toBe(0);
    expect(weeklyStreak(h).best).toBe(1);
  });

  it('completion is judged against the goal, not against every day', () => {
    const h = habit({ weeklyGoal: 3, createdAt: `${ago(13)}T00:00:00.000Z`, completedDates: [ago(1), ago(3), ago(5), ago(8), ago(10), ago(12)] });
    expect(completionRate(h, 14)).toBe(100);
  });
});

describe('daily habits keep the day streak', () => {
  it('counts consecutive days ending today or yesterday', () => {
    expect(getHabitStreak(habit({ completedDates: [ago(2), ago(1), ago(0)] }))).toBe(3);
    expect(getHabitStreak(habit({ completedDates: [ago(2), ago(1)] }))).toBe(2);
    expect(getHabitStreak(habit({ completedDates: [ago(3), ago(1)] }))).toBe(1);
  });
});

describe('thisWeekCount', () => {
  it('counts from the local Monday, not the UTC date', () => {
    const mon = weekStartKey(todayStr());
    const sundayBefore = shiftDayKey(mon, -1);
    // Run under TZ=Asia/Kolkata this used to include the Sunday.
    expect(thisWeekCount([sundayBefore, mon])).toBe(1);
  });
});

describe('withCompletion', () => {
  it('ticks a missed day, with a log entry', () => {
    const h = withCompletion(habit(), ago(2), true);
    expect(h.completedDates).toEqual([ago(2)]);
    expect(h.log?.[0]?.date).toBe(ago(2));
  });
  it('takes a day back and is idempotent', () => {
    const done = withCompletion(habit(), ago(1), true);
    const back = withCompletion(withCompletion(done, ago(1), false), ago(1), false);
    expect(back.completedDates).toEqual([]);
    expect(back.log).toEqual([]);
  });
  it('sets a quantity habit to its target, or to zero', () => {
    const water = habit({ dailyTarget: 8 });
    expect(withCompletion(water, ago(1), true).dayCounts?.[ago(1)]).toBe(8);
    expect(withCompletion(withCompletion(water, ago(1), true), ago(1), false).dayCounts?.[ago(1)]).toBe(0);
  });
});

describe('reminderWeekdays', () => {
  it('is null for every day, and the weekdays otherwise', () => {
    expect(reminderWeekdays({})).toBeNull();
    expect(reminderWeekdays({ scheduledDays: [0, 1, 2, 3, 4, 5, 6] })).toBeNull();
    expect(reminderWeekdays({ scheduledDays: [5, 1, 3] })).toEqual([1, 3, 5]);
  });
});
