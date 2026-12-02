import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./miniAppSync', () => ({ pullMiniAppIfNewer: vi.fn(), pushMiniApp: vi.fn() }));
vi.mock('./expensesRemote', () => ({ pushExpensesStructured: vi.fn() }));
vi.mock('./expensesReminders', () => ({ syncExpenseReminders: vi.fn() }));
vi.mock('../../store/outbox', () => ({ uuidv4: () => 'id' }));

import { budgetStatus, categoryTotals, entryDateIso, entryDayKey, upsertTx, type Transaction } from './expenses';

const tx = (over: Partial<Transaction>): Transaction => ({ id: 'a', type: 'expense', amount: 10, category: 'Food', note: '', date: '2026-11-10T09:00:00.000Z', ...over });

describe('budgetStatus', () => {
  it('mid-month: remaining, days left including today, per-day allowance', () => {
    const s = budgetStatus(30000, 12000, '2026-11', '2026-11-21');
    expect(s).toMatchObject({ pct: 40, over: false, remaining: 18000, daysLeft: 10 });
    expect(s.perDay).toBe(1800);
  });
  it('over budget: bar capped at 100, nothing left per day', () => {
    const s = budgetStatus(1000, 1500, '2026-11', '2026-11-05');
    expect(s).toMatchObject({ pct: 100, over: true, remaining: -500, perDay: 0 });
  });
  it('a past month has no days left; a future month has all of them', () => {
    expect(budgetStatus(1000, 400, '2026-10', '2026-11-05')).toMatchObject({ daysLeft: 0, perDay: 0 });
    expect(budgetStatus(1000, 0, '2026-12', '2026-11-05').daysLeft).toBe(31);
  });
  it('the last day of the month still counts as one day left', () => {
    expect(budgetStatus(100, 0, '2026-11', '2026-11-30').daysLeft).toBe(1);
  });
});

describe('categoryTotals', () => {
  it('sums expenses by category, largest first, with shares; ignores income and party entries', () => {
    const r = categoryTotals([
      tx({ amount: 300, category: 'Food' }), tx({ id: 'b', amount: 100, category: 'Food' }),
      tx({ id: 'c', amount: 100, category: 'Travel' }),
      tx({ id: 'd', type: 'income', amount: 9999, category: 'Salary' }),
      tx({ id: 'e', type: 'sale', amount: 5000, category: 'sale' }),
    ]);
    expect(r.map(x => x.category)).toEqual(['Food', 'Travel']);
    expect(r[0]).toMatchObject({ amount: 400, share: 400 / 500 });
  });
  it('is empty when there is no spending, and respects the limit', () => {
    expect(categoryTotals([])).toEqual([]);
    const many = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((c, i) => tx({ id: c, category: c, amount: i + 1 }));
    expect(categoryTotals(many, 3)).toHaveLength(3);
  });
});

describe('entry dates', () => {
  it('today keeps the real time; another day is noon local', () => {
    const now = new Date(2026, 10, 30, 22, 15);
    expect(entryDateIso('2026-11-30', now)).toBe(now.toISOString());
    const other = new Date(entryDateIso('2026-11-28', now));
    expect(other.getHours()).toBe(12);
    expect(entryDayKey(entryDateIso('2026-11-28', now))).toBe('2026-11-28');
  });
});

describe('upsertTx', () => {
  it('replaces by id, otherwise adds to the front', () => {
    const a = tx({ id: 'a', amount: 1 });
    const b = tx({ id: 'b', amount: 2 });
    expect(upsertTx([a, b], { ...a, amount: 99 }).map(t => t.amount)).toEqual([99, 2]);
    expect(upsertTx([a], b).map(t => t.id)).toEqual(['b', 'a']);
  });
});
