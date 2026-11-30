import { describe, it, expect } from 'vitest';
import { jitterTime, planSlots, HORIZON_DAYS, JITTER_MINUTES, SKIP_DAY_PROB } from './nudgePlan';
import { DEFAULT_POLICY, isQuietHour } from './engagementModel';

const MIN = 60_000;
const day = () => new Date('2026-12-01T00:00:00');
const at = (h: number, m = 0) => new Date(`2026-12-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`);

/** A rand that yields the given values first, then 0.5 forever. */
const seq = (...first: number[]) => {
  const q = [...first];
  return () => (q.length ? (q.shift() as number) : 0.5);
};

describe('constants', () => {
  it('match the design', () => {
    expect(HORIZON_DAYS).toBe(3);
    expect(JITTER_MINUTES).toBe(45);
    expect(SKIP_DAY_PROB).toBe(0.15);
  });
});

describe('jitterTime', () => {
  it('moves up to 45 minutes either way on the same local day', () => {
    const base = new Date(day()); base.setHours(9, 0, 0, 0);
    expect(base.getTime() - jitterTime(day(), 9, () => 0, DEFAULT_POLICY).getTime()).toBe(45 * MIN);
    expect(jitterTime(day(), 9, () => 1, DEFAULT_POLICY).getTime() - base.getTime()).toBe(45 * MIN);
    expect(jitterTime(day(), 9, () => 0.5, DEFAULT_POLICY).getTime()).toBe(base.getTime());
  });
  it('falls back to the whole hour when the jitter lands in quiet hours', () => {
    // 08:00 − 45 min = 07:15, inside 22:00–08:00.
    expect(jitterTime(day(), 8, () => 0, DEFAULT_POLICY).getTime()).toBe(at(8).getTime());
  });
  it('never lands in quiet hours, for any allowed hour', () => {
    for (let h = 0; h < 24; h++) {
      if (isQuietHour(h, DEFAULT_POLICY)) continue;
      for (let i = 0; i <= 200; i++) {
        const t = jitterTime(day(), h, () => i / 200, DEFAULT_POLICY);
        expect(isQuietHour(t.getHours(), DEFAULT_POLICY), `h=${h} i=${i}`).toBe(false);
        expect(t.getDate()).toBe(1);
      }
    }
  });
});

const plan = (over: Partial<Parameters<typeof planSlots>[0]> = {}) => planSlots({
  hours: [9, 19], tone: 'playful', policy: DEFAULT_POLICY, now: at(6),
  rand: () => 0.5, hasLiveSignal: false, ...over,
});

describe('planSlots', () => {
  it('plans every hour on each of the next 3 days, ascending and in the future', () => {
    const s = plan();
    expect(s).toHaveLength(6);
    expect(s.map(x => x.dayOffset)).toEqual([0, 0, 1, 1, 2, 2]);
    for (let i = 1; i < s.length; i++) expect(s[i].at.getTime()).toBeGreaterThan(s[i - 1].at.getTime());
    expect(s.every(x => x.at.getTime() > at(6).getTime())).toBe(true);
  });
  it('gentle gets one slot per day', () => {
    const s = plan({ tone: 'gentle' });
    expect(s.map(x => x.dayOffset)).toEqual([0, 1, 2]);
    expect(s.every(x => x.at.getHours() === 9)).toBe(true);
  });
  it('a skipped day yields nothing, but a live signal protects today', () => {
    // First three rand values are the per-day skip decisions: skip day 0 only.
    expect(plan({ rand: seq(0, 0.5, 0.5) }).map(x => x.dayOffset)).toEqual([1, 1, 2, 2]);
    expect(plan({ rand: seq(0, 0.5, 0.5), hasLiveSignal: true })).toHaveLength(6);
  });
  it('a live signal does not protect today on a gentle day', () => {
    expect(plan({ tone: 'gentle', rand: seq(0, 0.5, 0.5), hasLiveSignal: true }).map(x => x.dayOffset)).toEqual([1, 2]);
  });
  it('still schedules something when every day is skipped', () => {
    const s = plan({ rand: () => 0 });
    expect(s.length).toBeGreaterThanOrEqual(1);
    expect(new Set(s.map(x => x.dayOffset)).size).toBe(1);
  });
  it('restores the earliest day that has a future slot when the skip would empty the plan', () => {
    // 20:00 now: today has nothing left, so the surviving day is tomorrow.
    const s = plan({ now: at(20), rand: () => 0 });
    expect(s.length).toBeGreaterThanOrEqual(1);
    expect(new Set(s.map(x => x.dayOffset))).toEqual(new Set([1]));
  });
  it('never returns a slot in the past or within a minute of now', () => {
    const s = plan({ hours: [21], now: at(21, 50) });
    expect(s.map(x => x.dayOffset)).toEqual([1, 2]);
    const edge = plan({ hours: [21], now: new Date(at(21).getTime() - 30_000) });
    expect(edge.every(x => x.at.getTime() > at(21).getTime() - 30_000 + MIN)).toBe(true);
    expect(edge.map(x => x.dayOffset)).not.toContain(0);
  });
  it('plans nothing without hours', () => {
    expect(plan({ hours: [] })).toEqual([]);
  });
});
