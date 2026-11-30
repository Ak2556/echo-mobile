import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./miniAppSync', () => ({ pullMiniAppIfNewer: vi.fn(), pushMiniApp: vi.fn() }));

import { DEFAULT_POMODORO_SETTINGS, goalStreak, sessionsOn, todayStats, weekBars, type FocusSession, type PomodoroDoc } from './pomodoro';
import { localDayKey } from '../core/localDate';

const at = (d: Date): FocusSession => ({ id: String(d.getTime()), label: '', minutes: 25, at: d.toISOString() });
const doc = (sessions: FocusSession[], dailyGoal = 2): PomodoroDoc => ({ sessions, settings: { ...DEFAULT_POMODORO_SETTINGS, dailyGoal } });

describe('a session belongs to the local day it was finished on', () => {
  it('1:30 am local counts for that day (UTC date can be the day before)', () => {
    const early = new Date(2026, 10, 30, 1, 30);
    expect(sessionsOn([at(early)], '2026-11-30')).toHaveLength(1);
    expect(sessionsOn([at(early)], '2026-11-29')).toHaveLength(0);
  });

  it('11:30 pm local counts for that day (UTC date can be the day after)', () => {
    const late = new Date(2026, 10, 30, 23, 30);
    expect(sessionsOn([at(late)], '2026-11-30')).toHaveLength(1);
    expect(sessionsOn([at(late)], '2026-12-01')).toHaveLength(0);
  });

  it("today's stats, the week bars and the streak all agree", () => {
    const now = new Date();
    const justAfterMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 20);
    const d = doc([at(justAfterMidnight), at(new Date(justAfterMidnight.getTime() + 60_000))]);
    expect(todayStats(d).count).toBe(2);
    expect(weekBars(d).find(b => b.isToday)?.count).toBe(2);
    expect(goalStreak(d)).toBe(1);
    expect(localDayKey(justAfterMidnight)).toBe(localDayKey());
  });
});
