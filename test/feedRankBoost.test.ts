import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isActiveThisWeek } from '../lib/retention/ranks';
import { RANK_BOOST_FULL_AT, RANK_BOOST_MAX } from '../lib/retention/rankBoost';

/**
 * The feeds rank in SQL, so the boost is defined there; lib/retention/rankBoost.ts mirrors it. These fail if the two
 * disagree, if a feed function stops using the boost or uses it twice, if the helper becomes callable by users, or
 * if a feed function loses its owner-privileges setup. The migration is the live definitions of the two feed
 * functions with the boost lines added, so the safety clauses (blocks, mutes, the moderation gate) are the same ones.
 */

const dir = join(process.cwd(), 'supabase/migrations');
const file = readdirSync(dir).find(f => f.endsWith('_rank_activity_boost.sql'));
if (!file) throw new Error('the rank_activity_boost migration is missing');
const sql = readFileSync(join(dir, file), 'utf8');

const at = (needle: string) => {
  const i = sql.indexOf(needle);
  if (i === -1) throw new Error(`not found in the migration: ${needle}`);
  return i;
};
const helper = sql.slice(at('create or replace function public.rank_activity_boost'), at('revoke all on function public.rank_activity_boost'));
const ranked = sql.slice(at('CREATE OR REPLACE FUNCTION public.get_ranked_feed'), at('CREATE OR REPLACE FUNCTION public.get_personal_feed'));
const personal = sql.slice(at('CREATE OR REPLACE FUNCTION public.get_personal_feed'), at('-- CREATE OR REPLACE keeps the existing privileges'));
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe('the SQL boost is the one TypeScript describes', () => {
  it('has the same cap, the same point where it stops growing, and a week of activity', () => {
    expect(Number(/else (\d\.\d+) \* least\(1\.0/.exec(helper)?.[1])).toBe(RANK_BOOST_MAX);
    expect(Number(/ln\(1\.0::float8 \+ (\d+)\.0::float8\)/.exec(helper)?.[1])).toBe(RANK_BOOST_FULL_AT);
    expect(Number(/interval '(\d+) days'/.exec(helper)?.[1])).toBe(7);
    const now = new Date('2026-12-04T12:00:00Z');
    expect(isActiveThisWeek('2026-11-27T12:00:00Z', now)).toBe(true);
    expect(isActiveThisWeek('2026-11-27T11:59:59Z', now)).toBe(false);
  });

  it('is zero for no activity at all, and clamps negative points', () => {
    expect(helper).toContain('p_active_at is null or p_active_at <');
    expect(helper).toContain('greatest(coalesce(p_points, 0), 0)');
  });
});

describe('the feeds use it, once each, and nothing else about them changed', () => {
  it('get_ranked_feed and get_personal_feed each call the boost exactly once', () => {
    expect(count(ranked, 'public.rank_activity_boost('), 'get_ranked_feed').toBe(1);
    expect(count(personal, 'public.rank_activity_boost('), 'get_personal_feed').toBe(1);
  });

  it('reads the author\'s rank, not the viewer\'s anything', () => {
    expect(ranked).toContain('rank_activity_boost(r.rank_points, r.rank_active_at)');
    expect(personal).toContain('rank_activity_boost(p.rank_points, p.rank_active_at)');
  });

  it('still run as their owner with a fixed search_path', () => {
    for (const [name, body] of [['get_ranked_feed', ranked], ['get_personal_feed', personal]] as const) {
      expect(body, name).toContain('SECURITY DEFINER');
      expect(body, name).toContain("SET search_path TO 'public'");
    }
  });

  it('still exclude what the viewer blocked or muted, and anything that has not passed moderation', () => {
    for (const [name, body] of [['get_ranked_feed', ranked], ['get_personal_feed', personal]] as const) {
      expect(body, name).toContain('user_blocks');
      expect(body, name).toContain('user_mutes');
      expect(body, name).toContain('check_content = true');
    }
    expect(personal).toContain('can_be_profiled');
    expect(personal).toContain('not_interested');
  });

  it('keeps the privileges the two feed functions had', () => {
    expect(sql).toMatch(/revoke all on function public\.get_ranked_feed\([^)]*\) from public, anon;/);
    expect(sql).toMatch(/grant execute on function public\.get_ranked_feed\([^)]*\) to authenticated, service_role;/);
    expect(sql).toMatch(/revoke all on function public\.get_personal_feed\([^)]*\) from public, anon;/);
    expect(sql).toMatch(/grant execute on function public\.get_personal_feed\([^)]*\) to authenticated, service_role;/);
  });

  it('keeps the helper out of reach of everyone but the functions that run as their owner', () => {
    expect(sql).toContain('revoke all on function public.rank_activity_boost(integer, timestamptz) from public, anon, authenticated;');
    expect(sql).not.toMatch(/grant execute on function public\.rank_activity_boost/);
  });
});

describe('it is a nudge, not a lever', () => {
  it('is smaller than every other signal in the For You multiplier', () => {
    const multiplier = personal.slice(personal.indexOf('+ 0.6 * greatest'), personal.indexOf('public.rank_activity_boost('));
    const others = [...multiplier.matchAll(/\+\s*(0\.\d+)\s*\*/g)].map(m => Number(m[1]));
    expect(others.length, 'taste, following and affinity are the three it sits beside').toBe(3);
    expect(Math.min(...others)).toBeGreaterThan(RANK_BOOST_MAX);
  });

  it('adds to the For You multiplier rather than multiplying it, so it cannot compound with the others', () => {
    expect(personal).toMatch(/\+ public\.rank_activity_boost\(p\.rank_points, p\.rank_active_at\)\s*\)/);
  });
});
