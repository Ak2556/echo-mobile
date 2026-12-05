import { RANK_TIERS, isActiveThisWeek } from './ranks';

/**
 * The feed boost a rank gives your echoes. The algorithm rewards what people do as participants: rank points
 * count posting, commenting and what other people do with your echoes (with daily caps, other people only, once
 * per person per post), so they are hard to pump, and they nudge where your echoes appear.
 *
 * This mirrors rank_activity_boost() in supabase/migrations/20261204200000_rank_activity_boost.sql, which is what
 * the feeds actually use; test/feedRankBoost.test.ts fails if the two drift. The client does not rank anything.
 * This exists so a screen can say what the boost is without guessing, and so the formula has tests.
 *
 *   boost = 0.25 * min(1, ln(1 + points) / ln(1 + 2000))   while active this week, else 0
 *
 * Log-scaled so the first points count most and a large account cannot run away; capped at +25%, reached at the
 * top tier's threshold.
 */

/** The most a rank can add. Smaller than every other signal in the personalised feed (0.4 to 0.6). */
export const RANK_BOOST_MAX = 0.25;

/** The points at which the boost stops growing: the top tier's threshold. */
export const RANK_BOOST_FULL_AT = RANK_TIERS[RANK_TIERS.length - 1].min;

/**
 * The boost for someone with `points` rank points whose last post or comment was at `lastActiveAt`, 0 to
 * RANK_BOOST_MAX. Zero once they have been quiet for more than a week: "Active this week" on the rank card is the
 * same test, so a boost is never held by someone who has gone quiet.
 */
export function rankActivityBoost(points: number, lastActiveAt: string | null | undefined, now: Date = new Date()): number {
  if (!isActiveThisWeek(lastActiveAt, now)) return 0;
  const p = Number.isFinite(points) ? Math.max(0, points) : 0;
  return RANK_BOOST_MAX * Math.min(1, Math.log(1 + p) / Math.log(1 + RANK_BOOST_FULL_AT));
}
