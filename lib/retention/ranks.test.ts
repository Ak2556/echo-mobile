import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LADDER_MIN_STEP, RANK_RULES, RANK_TIERS, STREAK_WEEK,
  isActiveThisWeek, ladderProgress, rankProgress, rankSources, streakWeek, tierByLevel, tierFor,
} from './ranks';

const migration = readFileSync('supabase/migrations/20260930150000_ranks.sql', 'utf8');

describe('tiers match the database', () => {
  it('every threshold in rank_tier_for() is a tier here, at the same level', () => {
    const sqlTiers = [...migration.matchAll(/when p_points >= (\d+)\s+then (\d)/g)].map(m => ({ min: Number(m[1]), level: Number(m[2]) }));
    expect(sqlTiers).toHaveLength(RANK_TIERS.length - 1);
    for (const { min, level } of sqlTiers) {
      expect(RANK_TIERS[level].min, `tier ${level}`).toBe(min);
    }
  });
});

describe('the rules match the database', () => {
  // rank_breakdowns() ends each source `... * N as pts`, in this order: posts, co-author, comments received,
  // re-echoes received, likes received, comments made. The card shows "43 × 10", so a drifted rate would put a
  // wrong sum on the screen.
  it('every rate is the multiplier in rank_breakdowns(), in the same order', () => {
    const sqlRates = [...migration.matchAll(/\* (\d+) as pts/g)].map(m => Number(m[1]));
    expect(sqlRates).toEqual(RANK_RULES.map(r => r.value));
  });

  it('the daily caps are the least(n, N) in the database', () => {
    const sqlCaps = [...migration.matchAll(/least\(n, (\d+)\)/g)].map(m => Number(m[1]));
    expect(sqlCaps).toEqual(RANK_RULES.filter(r => r.perDay).map(r => r.perDay));
  });

  it('the rate shown in words is the rate that is used', () => {
    for (const r of RANK_RULES) {
      expect(r.points, r.key).toContain(`+${r.value}`);
      if (r.perDay) expect(r.points, r.key).toContain(`${r.perDay} a day`);
    }
  });

  it('each source has its own colour in the breakdown bar', () => {
    expect(new Set(RANK_RULES.map(r => r.color)).size).toBe(RANK_RULES.length);
  });
});

describe('ladderProgress', () => {
  it('puts you on the tier\'s node, with a visible step toward the next one just after a rank-up', () => {
    // 751 points: one point into Resonant (750 to 2000). Without the minimum this is 0.08% and invisible.
    const p = ladderProgress(751);
    expect(p).toMatchObject({ level: 4, steps: 5 });
    expect(p.fill).toBeCloseTo((4 + LADDER_MIN_STEP) / 5);
    expect(p.fill).toBeGreaterThan(4 / 5);
  });

  it('sits exactly on the node when you have only just reached the tier, and at the start with nothing', () => {
    expect(ladderProgress(750).fill).toBeCloseTo(4 / 5);
    expect(ladderProgress(0).fill).toBe(0);
  });

  it('measures real progress once it is more than the minimum', () => {
    expect(ladderProgress(1375).fill).toBeCloseTo((4 + 0.5) / 5); // halfway from 750 to 2000
  });

  it('is full at the top tier', () => {
    expect(ladderProgress(2000)).toMatchObject({ level: 5, fill: 1 });
    expect(ladderProgress(9000).fill).toBe(1);
  });

  it('never goes backwards or outside the track as points grow', () => {
    let last = 0;
    for (let points = 0; points <= 2500; points += 1) {
      const { fill } = ladderProgress(points);
      expect(fill, `at ${points} points`).toBeGreaterThanOrEqual(last);
      expect(fill).toBeLessThanOrEqual(1);
      last = fill;
    }
  });
});

describe('rankSources', () => {
  // The breakdown on the owner's own profile, 2026-12-04 (751 points).
  const mine = { posts: 430, coauthor: 0, comments_received: 27, reposts_received: 12, likes_received: 180, comments_made: 102 };

  it('orders sources by what they gave, leaves out the empty ones and adds up to the total', () => {
    const { total, sources } = rankSources(mine);
    expect(total).toBe(751);
    expect(sources.map(s => s.key)).toEqual(['posts', 'likes_received', 'comments_made', 'comments_received', 'reposts_received']);
    expect(sources.reduce((sum, s) => sum + s.points, 0)).toBe(751);
    expect(sources.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
  });

  it('turns points back into the actions that counted', () => {
    const byKey = Object.fromEntries(rankSources(mine).sources.map(s => [s.key, s]));
    expect(byKey.posts).toMatchObject({ count: 43, rate: 10, points: 430 });
    expect(byKey.likes_received).toMatchObject({ count: 180, rate: 1 });
    expect(byKey.comments_made).toMatchObject({ count: 51, rate: 2 });
    expect(byKey.comments_received).toMatchObject({ count: 9, rate: 3 });
    expect(byKey.reposts_received).toMatchObject({ count: 3, rate: 4 });
  });

  it('knows the biggest source is posting, at 57%', () => {
    const [top] = rankSources(mine).sources;
    expect(top.label).toBe('Posts');
    expect(Math.round(top.share * 100)).toBe(57);
  });

  it('has nothing to show for a new account, or for missing or bad data', () => {
    expect(rankSources({})).toEqual({ total: 0, sources: [] });
    expect(rankSources(null)).toEqual({ total: 0, sources: [] });
    expect(rankSources(undefined).sources).toEqual([]);
    const odd = rankSources({ posts: Number.NaN, likes_received: -5, comments_made: 4 });
    expect(odd.total).toBe(4);
    expect(odd.sources.map(s => s.key)).toEqual(['comments_made']);
  });

  it('keeps the rules\' order between equal sources', () => {
    const tie = rankSources({ posts: 10, coauthor: 10 });
    expect(tie.sources.map(s => s.key)).toEqual(['posts', 'coauthor']);
  });
});

describe('streakWeek', () => {
  it('has nothing without a streak', () => {
    expect(streakWeek(0)).toBeNull();
    expect(streakWeek(-3)).toBeNull();
    expect(streakWeek(Number.NaN)).toBeNull();
  });

  it('lights one day for a first day and points at tomorrow', () => {
    expect(streakWeek(1)).toEqual({ days: 1, lit: 1, tomorrow: 2 });
  });

  it('lights the whole week once you pass it, and keeps counting the days', () => {
    expect(streakWeek(7)).toMatchObject({ lit: STREAK_WEEK, tomorrow: 8 });
    expect(streakWeek(12)).toEqual({ days: 12, lit: STREAK_WEEK, tomorrow: 13 });
  });

  it('rounds a fractional count down', () => {
    expect(streakWeek(2.9)).toEqual({ days: 2, lit: 2, tomorrow: 3 });
  });
});

describe('tierFor', () => {
  it('uses the thresholds', () => {
    expect(tierFor(0).name).toBe('Newcomer');
    expect(tierFor(9).name).toBe('Newcomer');
    expect(tierFor(10).name).toBe('Voice');   // one post
    expect(tierFor(377).name).toBe('Contributor');
    expect(tierFor(5000).name).toBe('Luminary');
  });

  it('tierByLevel clamps bad stored values', () => {
    expect(tierByLevel(undefined).level).toBe(0);
    expect(tierByLevel(9).level).toBe(5);
  });
});

describe('rankProgress', () => {
  it('measures from the current tier to the next', () => {
    const p = rankProgress(42);
    expect(p.current.name).toBe('Voice');
    expect(p.next?.name).toBe('Regular');
    expect(p.toGo).toBe(33);
    expect(p.fraction).toBeCloseTo((42 - 10) / (75 - 10));
  });

  it('is full at the top tier', () => {
    expect(rankProgress(2500)).toMatchObject({ next: null, fraction: 1, toGo: 0 });
  });
});

describe('isActiveThisWeek', () => {
  const now = new Date('2026-09-30T12:00:00Z');
  it('is true within 7 days and false after', () => {
    expect(isActiveThisWeek('2026-09-25T12:00:00Z', now)).toBe(true);
    expect(isActiveThisWeek('2026-09-20T12:00:00Z', now)).toBe(false);
    expect(isActiveThisWeek(null, now)).toBe(false);
  });
});
