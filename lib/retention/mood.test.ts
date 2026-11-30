import { beforeEach, describe, expect, it } from 'vitest';
import { persistDelete } from '../../store/persist';
import {
  checkInDue, toneUpload, getMood, recordMood, currentTone, isCheckInDue, dismissCheckInToday,
  hasAnsweredSharing, markSharingAnswered, clearMoodData, isToneSharingOn,
} from './mood';
import { persistSet } from '../../store/persist';

const H = 60 * 60 * 1000;
const local = (iso: string) => new Date(iso);

describe('checkInDue', () => {
  it('is due when nothing was tapped or dismissed today', () => {
    expect(checkInDue(null, null, local('2026-12-01T09:00:00'))).toBe(true);
  });
  it('is not due after a tap today', () => {
    const r = { level: 4 as const, at: local('2026-12-01T07:30:00').toISOString() };
    expect(checkInDue(r, null, local('2026-12-01T21:00:00'))).toBe(false);
  });
  it('is due again on a new local day even though last night\'s mood is still fresh', () => {
    const r = { level: 2 as const, at: local('2026-11-30T23:50:00').toISOString() };
    expect(checkInDue(r, null, local('2026-12-01T08:00:00'))).toBe(true);
  });
  it('is not due after a dismissal today, but is tomorrow', () => {
    expect(checkInDue(null, '2026-12-01', local('2026-12-01T09:00:00'))).toBe(false);
    expect(checkInDue(null, '2026-12-01', local('2026-12-02T09:00:00'))).toBe(true);
  });
});

describe('toneUpload', () => {
  const now = local('2026-12-01T12:00:00');
  const fresh = { level: 5 as const, at: new Date(now.getTime() - 2 * H).toISOString() };

  it('sends the tone and its timestamp only when consented, sharing and fresh', () => {
    expect(toneUpload({ consented: true, sharing: true, reading: fresh, now }))
      .toEqual({ mood_tone: 'hype', mood_tone_at: fresh.at });
  });
  it('sends explicit nulls in every other case, so an old tone cannot linger', () => {
    const nulls = { mood_tone: null, mood_tone_at: null };
    expect(toneUpload({ consented: true, sharing: false, reading: fresh, now })).toEqual(nulls);
    expect(toneUpload({ consented: false, sharing: true, reading: fresh, now })).toEqual(nulls);
    expect(toneUpload({ consented: true, sharing: true, reading: null, now })).toEqual(nulls);
    const stale = { level: 5 as const, at: new Date(now.getTime() - 37 * H).toISOString() };
    expect(toneUpload({ consented: true, sharing: true, reading: stale, now })).toEqual(nulls);
  });
});

describe('stored mood', () => {
  beforeEach(() => {
    for (const k of ['mood:latest', 'mood:dismissedDay', 'mood:sharingAnswered']) persistDelete(k);
  });

  it('keeps only the latest tap', () => {
    const now = local('2026-12-01T09:00:00');
    recordMood(2, now);
    const second = recordMood(5, new Date(now.getTime() + 60_000));
    expect(getMood()).toEqual(second);
    expect(currentTone(new Date(now.getTime() + 2 * 60_000))).toBe('hype');
  });
  it('stops being a tone after 36 hours', () => {
    const now = local('2026-12-01T09:00:00');
    recordMood(1, now);
    expect(currentTone(new Date(now.getTime() + 35 * H))).toBe('gentle');
    expect(currentTone(new Date(now.getTime() + 37 * H))).toBeNull();
  });
  it('hides the card after a tap or a dismissal', () => {
    const now = local('2026-12-01T09:00:00');
    expect(isCheckInDue(now)).toBe(true);
    dismissCheckInToday(now);
    expect(isCheckInDue(now)).toBe(false);
    expect(isCheckInDue(local('2026-12-02T09:00:00'))).toBe(true);
    recordMood(3, local('2026-12-02T09:05:00'));
    expect(isCheckInDue(local('2026-12-02T20:00:00'))).toBe(false);
  });
  it('remembers that the sharing question was answered', () => {
    expect(hasAnsweredSharing()).toBe(false);
    markSharingAnswered();
    expect(hasAnsweredSharing()).toBe(true);
  });

  it('forgets everything about the person on sign-out, including the sharing answer', () => {
    const now = local('2026-12-01T09:00:00');
    recordMood(2, now);
    dismissCheckInToday(now);
    markSharingAnswered();
    persistSet('moodToneSharing', true);
    clearMoodData();
    expect(getMood()).toBeNull();
    expect(hasAnsweredSharing()).toBe(false);
    expect(isToneSharingOn()).toBe(false);
    expect(isCheckInDue(now)).toBe(true);
  });
});
