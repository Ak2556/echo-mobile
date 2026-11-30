import { describe, expect, it } from 'vitest';
import { localDayKey, localDayKeyOfIso, shiftDayKey } from './localDate';

describe('localDayKeyOfIso', () => {
  it('is the local day of a timestamp, whatever the UTC date is', () => {
    expect(localDayKeyOfIso(new Date(2026, 10, 30, 1, 30).toISOString())).toBe('2026-11-30');
    expect(localDayKeyOfIso(new Date(2026, 10, 30, 23, 30).toISOString())).toBe('2026-11-30');
  });
  it('returns a bare day key unchanged, and nothing for rubbish', () => {
    expect(localDayKeyOfIso('2026-11-30')).toBe('2026-11-30');
    expect(localDayKeyOfIso('not a date')).toBe('');
    expect(localDayKeyOfIso('')).toBe('');
  });
  it('agrees with localDayKey for now', () => {
    expect(localDayKeyOfIso(new Date().toISOString())).toBe(localDayKey());
  });
});

describe('shiftDayKey', () => {
  it('steps across month and year ends', () => {
    expect(shiftDayKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDayKey('2026-03-01', -1)).toBe('2026-02-28');
  });
});
