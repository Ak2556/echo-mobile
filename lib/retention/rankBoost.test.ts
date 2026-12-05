import { describe, expect, it } from 'vitest';
import { RANK_TIERS } from './ranks';
import { RANK_BOOST_FULL_AT, RANK_BOOST_MAX, rankActivityBoost } from './rankBoost';

const now = new Date('2026-12-04T12:00:00Z');
const active = '2026-12-03T12:00:00Z'; // yesterday
const pct = (points: number) => Math.round(rankActivityBoost(points, active, now) * 100);

describe('rankActivityBoost', () => {
  it('gives each tier the boost the migration and the docs quote', () => {
    // Newcomer 0, Voice 10, Regular 75, Contributor 250, Resonant 750, Luminary 2000.
    expect(RANK_TIERS.map(t => pct(t.min))).toEqual([0, 8, 14, 18, 22, 25]);
  });

  it('stops at 25% and stops growing at the top tier\'s threshold', () => {
    expect(RANK_BOOST_MAX).toBe(0.25);
    expect(RANK_BOOST_FULL_AT).toBe(2000);
    expect(rankActivityBoost(2000, active, now)).toBeCloseTo(0.25);
    expect(rankActivityBoost(50_000, active, now)).toBeCloseTo(0.25);
  });

  it('is nothing for someone who has been quiet for more than a week, or never active', () => {
    expect(rankActivityBoost(751, '2026-11-20T12:00:00Z', now)).toBe(0);
    expect(rankActivityBoost(751, null, now)).toBe(0);
    expect(rankActivityBoost(751, undefined, now)).toBe(0);
  });

  it('counts a week exactly as "active this week" does, to the second', () => {
    expect(rankActivityBoost(751, '2026-11-27T12:00:01Z', now)).toBeGreaterThan(0); // 7 days less a second
    expect(rankActivityBoost(751, '2026-11-27T12:00:00Z', now)).toBeGreaterThan(0); // exactly 7 days
    expect(rankActivityBoost(751, '2026-11-27T11:59:59Z', now)).toBe(0);            // 7 days and a second
  });

  it('never goes backwards as points grow, and never passes the cap', () => {
    let last = 0;
    for (let points = 0; points <= 5000; points += 1) {
      const boost = rankActivityBoost(points, active, now);
      expect(boost, `at ${points} points`).toBeGreaterThanOrEqual(last);
      expect(boost).toBeLessThanOrEqual(RANK_BOOST_MAX + 1e-12);
      last = boost;
    }
  });

  it('rewards the first points most: the first tenth of the way is worth more than a tenth of the cap', () => {
    expect(rankActivityBoost(200, active, now)).toBeGreaterThan(RANK_BOOST_MAX * 0.1 * 5);
  });

  it('counts bad points as nothing', () => {
    expect(rankActivityBoost(Number.NaN, active, now)).toBe(0);
    expect(rankActivityBoost(-40, active, now)).toBe(0);
  });
});
