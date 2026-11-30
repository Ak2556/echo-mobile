import { describe, expect, it } from 'vitest';
import { parseTaskInput } from './taskInput';

// Monday 30 November 2026, 10:00 local.
const now = new Date(2026, 10, 30, 10, 0, 0);

describe('parseTaskInput', () => {
  it('"Call mom tomorrow at 5pm" is tomorrow at 17:00 and drops the words', () => {
    const t = parseTaskInput('Call mom tomorrow at 5pm', now);
    expect(t.title).toBe('Call mom');
    expect(t.due).toBe('2026-12-01');
    expect(t.alarmTime).toEqual({ hour: 17, minute: 0 });
    expect(t.matched).toBe(true);
  });

  it('leaves an ordinary title alone', () => {
    for (const title of ['Buy milk', 'Night shift handover', 'Morning pages', 'Book the sat nav']) {
      const t = parseTaskInput(title, now);
      expect(t.matched).toBe(false);
      expect(t.title).toBe(title);
      expect(t.alarmTime).toBeNull();
    }
  });

  it('reads repeats', () => {
    expect(parseTaskInput('Water plants every day', now)).toMatchObject({ title: 'Water plants', repeat: 'daily', due: '2026-11-30' });
    expect(parseTaskInput('Standup every weekday at 9:30 am', now)).toMatchObject({ title: 'Standup', repeat: 'weekdays', alarmTime: { hour: 9, minute: 30 } });
    expect(parseTaskInput('Pay rent monthly', now)).toMatchObject({ title: 'Pay rent', repeat: 'monthly' });
    expect(parseTaskInput('Review goals every week', now).repeat).toBe('weekly');
  });

  it('"every Friday" repeats weekly and starts on the next Friday', () => {
    const t = parseTaskInput('Gym every Friday 7am', now);
    expect(t).toMatchObject({ title: 'Gym', repeat: 'weekly', due: '2026-12-04', alarmTime: { hour: 7, minute: 0 } });
  });

  it('a weekday name is the next one, never today', () => {
    expect(parseTaskInput('Dentist on Friday', now)).toMatchObject({ title: 'Dentist', due: '2026-12-04', repeat: undefined });
    // 30 Nov 2026 is a Monday: "next monday" is a week away.
    expect(parseTaskInput('Report next monday', now).due).toBe('2026-12-07');
  });

  it('a short weekday only counts after on / next / every', () => {
    expect(parseTaskInput('Meet on fri', now).due).toBe('2026-12-04');
    expect(parseTaskInput('Sat nav broken', now).matched).toBe(false);
  });

  it('an explicit day beats a weekday name', () => {
    expect(parseTaskInput('Call Ma tomorrow every friday', now)).toMatchObject({ due: '2026-12-01', repeat: 'weekly' });
  });
});
