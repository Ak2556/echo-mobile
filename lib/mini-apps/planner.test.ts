import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./miniAppSync', () => ({ pullMiniAppIfNewer: vi.fn(), pushMiniApp: vi.fn() }));

import { moveItem, openOn, plannerToday, rollOver, shiftPlannerDate, type PlannerItem } from './planner';
import { localDayKey } from '../core/localDate';

const item = (over: Partial<PlannerItem>): PlannerItem => ({ id: 'a', title: 't', date: '2026-11-29', slot: 'morning', done: false, createdAt: '2026-11-29T00:00:00.000Z', ...over });

describe('planner days are local days', () => {
  it('today is the local date', () => {
    expect(plannerToday()).toBe(localDayKey());
  });
  it('steps a day across month and year ends', () => {
    expect(shiftPlannerDate('2026-11-30', 1)).toBe('2026-12-01');
    expect(shiftPlannerDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftPlannerDate('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('moving what is left', () => {
  const items = [item({ id: 'a' }), item({ id: 'b', done: true }), item({ id: 'c', date: '2026-11-28' }), item({ id: 'd', slot: 'evening' })];
  it('openOn lists only the unfinished of that day', () => {
    expect(openOn(items, '2026-11-29').map(i => i.id)).toEqual(['a', 'd']);
  });
  it('rollOver moves the unfinished of a day, keeps their slot, leaves finished and other days', () => {
    const next = rollOver(items, '2026-11-29', '2026-11-30');
    expect(next.find(i => i.id === 'a')?.date).toBe('2026-11-30');
    expect(next.find(i => i.id === 'd')).toMatchObject({ date: '2026-11-30', slot: 'evening' });
    expect(next.find(i => i.id === 'b')?.date).toBe('2026-11-29');
    expect(next.find(i => i.id === 'c')?.date).toBe('2026-11-28');
  });
  it('moveItem moves one', () => {
    expect(moveItem(items, 'a', '2026-12-02').map(i => i.date)).toEqual(['2026-12-02', '2026-11-29', '2026-11-28', '2026-11-29']);
  });
});
