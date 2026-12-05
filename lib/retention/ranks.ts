/**
 * Rank tiers. A rank is status, and one small, capped nudge to how far your echoes travel in the feeds
 * (rankActivityBoost, in rankBoost.ts); it unlocks no features.
 *
 * Points are computed in Postgres (rank_breakdowns / get_my_rank in
 * supabase/migrations/20260930150000_ranks.sql). These thresholds mirror
 * rank_tier_for() there; lib/ranks.test.ts fails if the two drift.
 */

export interface RankTier {
  /** 0 … 5, as stored in profiles.rank_tier. */
  level: number;
  name: string;
  /** Points needed to reach this tier. */
  min: number;
  /** Mark colour. Readable on both the dark and light themes. */
  color: string;
}

export const RANK_TIERS: readonly RankTier[] = [
  { level: 0, name: 'Newcomer', min: 0, color: '#8A8F98' },
  { level: 1, name: 'Voice', min: 10, color: '#7FA05A' },
  { level: 2, name: 'Regular', min: 75, color: '#3E8EDE' },
  { level: 3, name: 'Contributor', min: 250, color: '#9B6BE0' },
  { level: 4, name: 'Resonant', min: 750, color: '#E08A2E' },
  { level: 5, name: 'Luminary', min: 2000, color: '#D4A017' },
];

export interface RankRule {
  key: RankBreakdownKey;
  /** The full rule, as the "all ways to earn points" list words it. */
  label: string;
  /** The rule's rate as shown, daily cap included: "+10 (3 a day)". */
  points: string;
  /** Points per counted action. Mirrors rank_breakdowns(); ranks.test.ts fails if the two drift. */
  value: number;
  /** A daily cap on counted actions, where there is one. */
  perDay?: number;
  /** The short name for a row that says how much this source gave you. */
  source: string;
  /** Colour of this source in the breakdown bar. A fixed data colour, readable on light and dark. */
  color: string;
}

/** How points are earned, in the order the profile card lists them. */
export const RANK_RULES: readonly RankRule[] = [
  { key: 'posts', label: 'Publish a post', points: '+10 (3 a day)', value: 10, perDay: 3, source: 'Posts', color: '#3E8EDE' },
  { key: 'coauthor', label: 'Co-author a post', points: '+10', value: 10, source: 'Co-authored posts', color: '#8A8F98' },
  { key: 'comments_received', label: 'Someone comments on your post', points: '+3', value: 3, source: 'Comments on your posts', color: '#7F77DD' },
  { key: 'reposts_received', label: 'Someone re-echoes your post', points: '+4', value: 4, source: 'Re-echoes', color: '#EF9F27' },
  { key: 'likes_received', label: 'Someone likes your post', points: '+1', value: 1, source: 'Likes on your posts', color: '#D4537E' },
  { key: 'comments_made', label: 'You comment on someone’s post', points: '+2 (10 a day)', value: 2, perDay: 10, source: 'Your comments', color: '#1D9E75' },
];

export type RankBreakdownKey =
  | 'posts' | 'coauthor' | 'comments_received' | 'reposts_received' | 'likes_received' | 'comments_made';

export interface MyRank {
  points: number;
  lastActiveAt: string | null;
  breakdown: Record<RankBreakdownKey, number>;
}

export function tierFor(points: number): RankTier {
  let tier = RANK_TIERS[0];
  for (const t of RANK_TIERS) if (points >= t.min) tier = t;
  return tier;
}

export function tierByLevel(level: number | null | undefined): RankTier {
  return RANK_TIERS[Math.max(0, Math.min(RANK_TIERS.length - 1, level ?? 0))];
}

/** Progress from this tier toward the next, 0..1; null at the top tier. */
export function rankProgress(points: number): { current: RankTier; next: RankTier | null; fraction: number; toGo: number } {
  const current = tierFor(points);
  const next = RANK_TIERS[current.level + 1] ?? null;
  if (!next) return { current, next: null, fraction: 1, toGo: 0 };
  const span = next.min - current.min;
  return { current, next, fraction: Math.max(0, Math.min(1, (points - current.min) / span)), toGo: next.min - points };
}

/**
 * Any progress past a tier's first step shows at least this much of the way to the next tier on the ladder.
 * Right after a rank-up you are a point or two into a tier a thousand points wide (0.08% at 751 of Resonant's
 * 750 to 2000), and a bar that rounds that to nothing looks broken. It is a hint that the track has started
 * to move, not a measurement: the number of points to go beside it is the exact figure.
 */
export const LADDER_MIN_STEP = 0.08;

/**
 * Where you stand on the whole ladder of tiers, for the progress track. `fill` is 0..1 along the track, which
 * runs from the first tier's mark to the last one's, so a tier is one `1 / steps` of it. Nodes sit at `level / steps`.
 */
export function ladderProgress(points: number): { level: number; steps: number; fill: number } {
  const { current, next, fraction } = rankProgress(points);
  const steps = RANK_TIERS.length - 1;
  if (!next) return { level: current.level, steps, fill: 1 };
  const into = fraction > 0 ? Math.max(LADDER_MIN_STEP, fraction) : 0;
  return { level: current.level, steps, fill: (current.level + into) / steps };
}

export interface RankSource {
  key: RankBreakdownKey;
  /** Short name of the source. */
  label: string;
  /** Points this source has given you. */
  points: number;
  /** The actions that counted: points / rate. A source with a daily cap counts only what fell inside it. */
  count: number;
  /** Points per counted action. */
  rate: number;
  /** Fraction of your total, 0..1. */
  share: number;
  color: string;
}

/** What each source has given you, biggest first, leaving out the ones that gave nothing. */
export function rankSources(breakdown: Partial<Record<RankBreakdownKey, number>> | null | undefined): { total: number; sources: RankSource[] } {
  const parts = RANK_RULES.map(rule => {
    const n = breakdown?.[rule.key];
    // A missing, negative or non-numeric value counts as nothing rather than poisoning the total.
    return { rule, points: typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0 };
  });
  const total = parts.reduce((sum, p) => sum + p.points, 0);
  if (total === 0) return { total: 0, sources: [] };
  const sources = parts
    .filter(p => p.points > 0)
    .map(({ rule, points }): RankSource => ({
      key: rule.key,
      label: rule.source,
      points,
      count: Math.round(points / rule.value),
      rate: rule.value,
      share: points / total,
      color: rule.color,
    }))
    // Array.prototype.sort is stable, so equal sources keep the order the rules list them in.
    .sort((a, b) => b.points - a.points);
  return { total, sources };
}

/** A week of streak days to light up: all seven once you pass a week. Null with no streak, as the old badge hid itself. */
export const STREAK_WEEK = 7;
export function streakWeek(streakDays: number): { days: number; lit: number; tomorrow: number } | null {
  if (!Number.isFinite(streakDays) || streakDays < 1) return null;
  const days = Math.floor(streakDays);
  return { days, lit: Math.min(days, STREAK_WEEK), tomorrow: days + 1 };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Posted or commented in the last 7 days. */
export function isActiveThisWeek(lastActiveAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!lastActiveAt) return false;
  const t = new Date(lastActiveAt).getTime();
  return Number.isFinite(t) && now.getTime() - t <= WEEK_MS;
}
