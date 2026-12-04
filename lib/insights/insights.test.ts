import { describe, expect, it } from 'vitest';
import {
  changeFrom,
  echoLabel,
  emptyTotals,
  engagementRate,
  engagements,
  formatCount,
  formatDay,
  formatPercent,
  hasActivity,
  parseInsights,
  SMALL_BASE,
  seriesFor,
  trendFacts,
  type InsightDay,
} from './insights';

const day = (d: string, over: Partial<InsightDay> = {}): InsightDay => ({ day: d, ...emptyTotals(), ...over });

const PAYLOAD = {
  days: 7,
  tz: 'Asia/Kolkata',
  from: '2026-11-28',
  to: '2026-12-04',
  totals: { views: 51, viewers: 9, likes: 60, comments: 5, reposts: 3, followers: 2 },
  previous: { views: 2, viewers: 2, likes: 1, comments: 0, reposts: 0, followers: 0 },
  all_time: { echoes: 43, likes: 140, comments: 13, reposts: 3, followers: 14 },
  daily: [{ day: '2026-12-04', views: 4, viewers: 3, likes: 1, comments: 0, reposts: 0, followers: 0 }],
  top_viewed: [{ id: 'e1', title: 'T', prompt: 'P', response: 'R', post_type: 'photo', created_at: '2026-12-01T00:00:00Z', views: 9, likes: 2, comments: 1, reposts: 0 }],
  top_engaged: [],
};

describe('parseInsights', () => {
  it('maps the RPC payload', () => {
    const p = parseInsights(PAYLOAD)!;
    expect(p.days).toBe(7);
    expect(p.tz).toBe('Asia/Kolkata');
    expect(p.totals).toEqual(PAYLOAD.totals);
    expect(p.previous).toEqual(PAYLOAD.previous);
    // No lifetime views: the table is pruned after 90 days, so it could only be a guess.
    expect(p.allTime).toEqual({ echoes: 43, likes: 140, comments: 13, reposts: 3, followers: 14 });
    expect(p.allTime).not.toHaveProperty('views');
    expect(p.daily[0]).toEqual({ day: '2026-12-04', views: 4, viewers: 3, likes: 1, comments: 0, reposts: 0, followers: 0 });
    expect(p.topViewed[0]).toMatchObject({ id: 'e1', postType: 'photo', views: 9 });
    expect(p.topEngaged).toEqual([]);
  });

  it('keeps previous null when the server withheld it', () => {
    expect(parseInsights({ ...PAYLOAD, previous: null })!.previous).toBeNull();
  });

  it('reads counts that arrive as strings and drops anything that is not a count', () => {
    const p = parseInsights({ ...PAYLOAD, totals: { views: '12', likes: -3, comments: null, reposts: 'x', followers: 1.9 } })!;
    expect(p.totals).toEqual({ views: 12, viewers: 0, likes: 0, comments: 0, reposts: 0, followers: 1 });
  });

  it('skips a listed echo with no id and survives missing lists', () => {
    const p = parseInsights({ totals: {}, top_viewed: [{ title: 'no id' }, null, 5] })!;
    expect(p.topViewed).toEqual([]);
    expect(p.daily).toEqual([]);
    expect(p.allTime.echoes).toBe(0);
    expect(p.tz).toBe('UTC');
  });

  it('refuses a response that is not an insights payload', () => {
    expect(parseInsights(null)).toBeNull();
    expect(parseInsights('nope')).toBeNull();
    expect(parseInsights({ days: 7 })).toBeNull();
  });
});

describe('engagementRate', () => {
  it('is engagements per view', () => {
    expect(engagements({ ...emptyTotals(), likes: 3, comments: 1, reposts: 1, followers: 9 })).toBe(5);
    expect(engagementRate({ ...emptyTotals(), views: 20, likes: 3, comments: 1, reposts: 1, followers: 9 })).toBeCloseTo(0.25);
  });

  it('is null, not zero, when nothing was viewed', () => {
    expect(engagementRate({ ...emptyTotals(), likes: 4 })).toBeNull();
    expect(engagementRate(emptyTotals())).toBeNull();
  });

  it('never passes 100%, which a late like on an old echo can otherwise do', () => {
    expect(engagementRate({ ...emptyTotals(), views: 2, likes: 7 })).toBe(1);
  });
});

describe('changeFrom', () => {
  it('reports the rounded percentage and its direction against a real base', () => {
    expect(changeFrom(150, 100)).toEqual({ kind: 'up', percent: 50, by: 50, small: false });
    expect(changeFrom(50, 100)).toEqual({ kind: 'down', percent: 50, by: 50, small: false });
    expect(changeFrom(100, 100)).toEqual({ kind: 'flat' });
    expect(changeFrom(1003, 1000)).toEqual({ kind: 'flat' });
  });

  it('tells a change against a tiny base as a count, because 1 to 3 is not "200%"', () => {
    expect(changeFrom(3, 1)).toMatchObject({ kind: 'up', by: 2, small: true });
    expect(changeFrom(2, 9)).toMatchObject({ kind: 'down', by: 7, small: true });
    // Still a move when the percentage rounds to nothing: one more is always one more.
    expect(changeFrom(10, 9)).toMatchObject({ kind: 'up', by: 1, small: true });
    expect(changeFrom(10, 10)).toEqual({ kind: 'flat' });
    expect(changeFrom(SMALL_BASE, SMALL_BASE)).toEqual({ kind: 'flat' });
    expect(changeFrom(15, SMALL_BASE)).toMatchObject({ small: false });
  });

  it('says "new" rather than infinity when the last period was empty', () => {
    expect(changeFrom(4, 0)).toEqual({ kind: 'new' });
    expect(changeFrom(0, 0)).toEqual({ kind: 'flat' });
  });

  it('has nothing to say without a previous period', () => {
    expect(changeFrom(4, null)).toBeNull();
    expect(changeFrom(4, undefined)).toBeNull();
  });
});

describe('hasActivity', () => {
  it('tells a quiet period from an active one', () => {
    expect(hasActivity(emptyTotals())).toBe(false);
    expect(hasActivity({ ...emptyTotals(), followers: 1 })).toBe(true);
  });
});

describe('trendFacts', () => {
  const daily = [day('2026-12-01', { views: 2 }), day('2026-12-02', { views: 7 }), day('2026-12-03'), day('2026-12-04', { views: 7 })];

  it('totals, averages and finds the peak (the latest, on a tie)', () => {
    expect(trendFacts(daily, 'views')).toEqual({ total: 16, peak: { day: '2026-12-04', value: 7 }, average: 4 });
  });

  it('has no peak when every day is zero', () => {
    expect(trendFacts(daily, 'likes')).toEqual({ total: 0, peak: null, average: 0 });
    expect(trendFacts([], 'views')).toEqual({ total: 0, peak: null, average: 0 });
  });

  it('uses the period total when the days do not add up to it (people reached)', () => {
    // The same person on two days is two daily viewers but one viewer in the period.
    const viewers = [day('2026-12-03', { viewers: 2 }), day('2026-12-04', { viewers: 2 })];
    expect(trendFacts(viewers, 'viewers').total).toBe(4);
    expect(trendFacts(viewers, 'viewers', 3).total).toBe(3);
    expect(trendFacts(viewers, 'viewers', 3).peak).toEqual({ day: '2026-12-04', value: 2 });
  });

  it('reads one metric as a plain series', () => {
    expect(seriesFor(daily, 'views')).toEqual([2, 7, 0, 7]);
  });
});

describe('echoLabel', () => {
  it('prefers the caption, then the title, then the response', () => {
    expect(echoLabel({ title: 'T', prompt: 'What I think', response: 'R' })).toBe('What I think');
    expect(echoLabel({ title: 'T', prompt: '', response: 'R' })).toBe('T');
    expect(echoLabel({ title: '', prompt: '', response: 'R' })).toBe('R');
  });

  it('is empty for a bare photo, and treats an old placeholder caption as no caption', () => {
    expect(echoLabel({ title: '', prompt: '', response: '' })).toBe('');
    expect(echoLabel({ title: '', prompt: '   ', response: '' })).toBe('');
    // Older bare photo and video posts saved the placeholder as both the prompt and the title.
    expect(echoLabel({ title: 'Photo post', prompt: 'Photo post', response: '' })).toBe('');
    expect(echoLabel({ title: 'Video post', prompt: 'Video post', response: 'Said it out loud' })).toBe('Said it out loud');
  });

  it('collapses whitespace and clips long text with an ellipsis', () => {
    expect(echoLabel({ title: '', prompt: 'a\n\n  b', response: '' })).toBe('a b');
    const clipped = echoLabel({ title: '', prompt: 'x'.repeat(200), response: '' }, 20);
    expect(clipped).toHaveLength(20);
    expect(clipped.endsWith('…')).toBe(true);
  });
});

describe('formatting', () => {
  it('shortens big counts and leaves small ones alone', () => {
    expect(formatCount(7, 'en')).toBe('7');
    expect(formatCount(1234, 'en')).toBe('1.2K');
    expect(formatCount(Number.NaN, 'en')).toBe('0');
  });

  it('formats a ratio as a whole percent', () => {
    expect(formatPercent(0.1234, 'en')).toBe('12%');
    expect(formatPercent(1, 'en')).toBe('100%');
  });

  it('names a local day without shifting it across a time-zone boundary', () => {
    expect(formatDay('2026-12-04', 'en')).toBe('Dec 4');
    expect(formatDay('2026-01-01', 'en')).toBe('Jan 1');
    expect(formatDay('not a day', 'en')).toBe('not a day');
  });
});
