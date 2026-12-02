import { describe, expect, it } from 'vitest';
import { relativeOffsetLabel, zoneOffsetMinutes } from './worldClockOffset';

const noon = Date.UTC(2026, 10, 30, 12, 0, 0); // 30 Nov 2026
const july = Date.UTC(2026, 6, 15, 12, 0, 0);

describe('zoneOffsetMinutes', () => {
  it('whole and half-hour zones', () => {
    expect(zoneOffsetMinutes('UTC', noon)).toBe(0);
    expect(zoneOffsetMinutes('Asia/Kolkata', noon)).toBe(330);
    expect(zoneOffsetMinutes('Asia/Kathmandu', noon)).toBe(345);
  });
  it('follows daylight saving, both hemispheres', () => {
    expect(zoneOffsetMinutes('America/New_York', noon)).toBe(-300);
    expect(zoneOffsetMinutes('America/New_York', july)).toBe(-240);
    expect(zoneOffsetMinutes('Europe/London', noon)).toBe(0);
    expect(zoneOffsetMinutes('Europe/London', july)).toBe(60);
    expect(zoneOffsetMinutes('Pacific/Auckland', noon)).toBe(780);
    expect(zoneOffsetMinutes('Pacific/Auckland', july)).toBe(720);
  });
  it('midnight is hour 0, not 24', () => {
    expect(zoneOffsetMinutes('Asia/Kolkata', Date.UTC(2026, 10, 29, 18, 30, 0))).toBe(330);
  });
});

describe('relativeOffsetLabel', () => {
  it('relative to a given local offset', () => {
    expect(relativeOffsetLabel('America/New_York', noon, 330)).toBe('-10h 30m');
    expect(relativeOffsetLabel('Europe/London', noon, 330)).toBe('-5h 30m');
    expect(relativeOffsetLabel('Asia/Kolkata', noon, -300)).toBe('+10h 30m');
    expect(relativeOffsetLabel('Asia/Kolkata', noon, 330)).toBe('Same time');
  });
  it('a bad zone gives an empty label rather than throwing', () => {
    expect(relativeOffsetLabel('Not/AZone', noon, 0)).toBe('');
  });
});
