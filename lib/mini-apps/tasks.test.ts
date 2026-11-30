import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./miniAppSync', () => ({ pullMiniAppIfNewer: vi.fn(), pushMiniApp: vi.fn() }));
vi.mock('./tasksRemote', () => ({ pushTasksStructured: vi.fn() }));

import { nextDue, nextOccurrence, sortOpenTasks, taskReminderAt, taskStats, type TaskItem } from './tasks';

const base = (over: Partial<TaskItem>): TaskItem => ({
  id: 'a', title: 't', done: false, priority: 'normal',
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', ...over,
});

describe('nextDue', () => {
  it('daily and weekly', () => {
    expect(nextDue('2026-12-31', 'daily')).toBe('2027-01-01');
    expect(nextDue('2026-11-30', 'weekly')).toBe('2026-12-07');
  });
  it('weekdays skip the weekend', () => {
    expect(nextDue('2026-12-04', 'weekdays')).toBe('2026-12-07'); // Fri -> Mon
    expect(nextDue('2026-12-02', 'weekdays')).toBe('2026-12-03');
  });
  it('monthly clamps to the end of a short month', () => {
    expect(nextDue('2027-01-31', 'monthly')).toBe('2027-02-28');
    expect(nextDue('2026-12-15', 'monthly')).toBe('2027-01-15');
    expect(nextDue('2026-11-30', 'monthly')).toBe('2026-12-30');
  });
});

describe('nextOccurrence', () => {
  const now = new Date(2026, 10, 30, 10, 0, 0);
  it('is null for a task that does not repeat', () => {
    expect(nextOccurrence(base({ due: '2026-11-30' }), 'n', now)).toBeNull();
  });
  it('creates the next, open copy with a new id and its alarm', () => {
    const next = nextOccurrence(base({ due: '2026-11-30', repeat: 'daily', alarmTime: { hour: 8, minute: 0 }, reminderId: 'old', subtasks: [{ id: 's', title: 'x', done: true }] }), 'n', now)!;
    expect(next).toMatchObject({ id: 'n', due: '2026-12-01', done: false, alarmTime: { hour: 8, minute: 0 }, reminderId: undefined });
    expect(next.subtasks![0].done).toBe(false);
  });
  it('skips days already gone instead of stacking overdue copies', () => {
    expect(nextOccurrence(base({ due: '2026-11-20', repeat: 'daily' }), 'n', now)!.due).toBe('2026-11-30');
  });
});

describe('taskReminderAt', () => {
  it('subtracts the lead time', () => {
    const at = taskReminderAt({ due: '2026-12-01', alarmTime: { hour: 17, minute: 0 }, remindBefore: 30 })!;
    expect(at.getHours()).toBe(16);
    expect(at.getMinutes()).toBe(30);
  });
  it('is the due time with no lead', () => {
    expect(taskReminderAt({ due: '2026-12-01', alarmTime: { hour: 17, minute: 0 } })!.getHours()).toBe(17);
  });
});

describe('sortOpenTasks', () => {
  const a = base({ id: 'a', due: '2026-12-05', priority: 'urgent' });
  const b = base({ id: 'b', due: '2026-11-28', priority: 'low' });
  const c = base({ id: 'c', priority: 'high' });
  it('by date puts overdue first and undated last', () => {
    expect(sortOpenTasks([c, a, b], 'date').map(t => t.id)).toEqual(['b', 'a', 'c']);
  });
  it('by priority puts urgent first', () => {
    expect(sortOpenTasks([b, c, a], 'priority').map(t => t.id)).toEqual(['a', 'c', 'b']);
  });
});

describe('taskStats', () => {
  it('counts overdue in what is due today', () => {
    const today = new Date();
    const key = (d: number) => { const x = new Date(today); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    const s = taskStats([base({ id: '1', due: key(-2) }), base({ id: '2', due: key(0) }), base({ id: '3', due: key(3) }), base({ id: '4', due: key(-1), done: true })]);
    expect(s).toMatchObject({ dueToday: 2, overdue: 1, open: 3, done: 1 });
  });
});
