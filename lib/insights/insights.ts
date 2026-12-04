import { withoutPlaceholderCaption } from '../feed/placeholderCaption';

/**
 * Insights: the shapes, and the arithmetic the screen shows, kept out of the component so each
 * rule has a test.
 *
 * What the server's numbers mean (get_my_insights, migration 20261204140000):
 *   views      people who opened an echo for the first time in the period (one row per person per
 *              echo), the author's own open included, exactly as the feed's view_count counts it
 *   likes      hearts, as the feed counts them
 *   comments   comments and replies
 *   reposts    re-echoes: plain reposts and quote posts
 *   followers  people who followed in the period and still do
 */

export const INSIGHT_WINDOWS = [7, 30, 90] as const;
export type InsightWindow = (typeof INSIGHT_WINDOWS)[number];
export const DEFAULT_INSIGHT_WINDOW: InsightWindow = 30;

export const INSIGHT_METRICS = ['views', 'likes', 'comments', 'reposts', 'followers'] as const;
export type InsightMetric = (typeof INSIGHT_METRICS)[number];

export interface InsightTotals {
  views: number;
  likes: number;
  comments: number;
  reposts: number;
  followers: number;
}

export interface InsightDay extends InsightTotals {
  /** The person's local calendar day, YYYY-MM-DD. */
  day: string;
}

export interface InsightEcho {
  id: string;
  title: string;
  prompt: string;
  response: string;
  postType: string;
  createdAt: string;
  views: number;
  likes: number;
  comments: number;
  reposts: number;
}

export interface MyInsights {
  days: number;
  tz: string;
  from: string;
  to: string;
  totals: InsightTotals;
  /** The period before this one, or null when it would reach past the 90 days views are kept. */
  previous: InsightTotals | null;
  /** The lifetime counters the feed shows. */
  allTime: InsightTotals & { echoes: number };
  daily: InsightDay[];
  topViewed: InsightEcho[];
  topEngaged: InsightEcho[];
}

const ZERO: InsightTotals = { views: 0, likes: 0, comments: 0, reposts: 0, followers: 0 };

/** Counts arrive as JSON numbers, but a bigint column can come back as a string. Anything else is 0. */
function count(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function totals(v: unknown): InsightTotals {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    views: count(o.views),
    likes: count(o.likes),
    comments: count(o.comments),
    reposts: count(o.reposts),
    followers: count(o.followers),
  };
}

function echo(v: unknown): InsightEcho | null {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const id = text(o.id);
  if (!id) return null;
  return {
    id,
    title: text(o.title),
    prompt: text(o.prompt),
    response: text(o.response),
    postType: text(o.post_type) || 'text',
    createdAt: text(o.created_at),
    views: count(o.views),
    likes: count(o.likes),
    comments: count(o.comments),
    reposts: count(o.reposts),
  };
}

function echoes(v: unknown): InsightEcho[] {
  return (Array.isArray(v) ? v : []).map(echo).filter((e): e is InsightEcho => e !== null);
}

/** The RPC's JSON, made safe to render. Null for a response that is not the insights payload at all. */
export function parseInsights(raw: unknown): MyInsights | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!o.totals || typeof o.totals !== 'object') return null;
  const life = (o.all_time && typeof o.all_time === 'object' ? o.all_time : {}) as Record<string, unknown>;
  return {
    days: count(o.days),
    tz: text(o.tz) || 'UTC',
    from: text(o.from),
    to: text(o.to),
    totals: totals(o.totals),
    previous: o.previous && typeof o.previous === 'object' ? totals(o.previous) : null,
    allTime: { ...totals(life), echoes: count(life.echoes) },
    daily: (Array.isArray(o.daily) ? o.daily : []).map(d => {
      const row = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
      return { day: text(row.day), ...totals(row) };
    }),
    topViewed: echoes(o.topViewed ?? o.top_viewed),
    topEngaged: echoes(o.topEngaged ?? o.top_engaged),
  };
}

/** The person's time zone, so days roll over at their midnight. UTC where the runtime cannot say. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Likes, comments and re-echoes: the things a person does after seeing an echo. */
export function engagements(t: InsightTotals): number {
  return t.likes + t.comments + t.reposts;
}

/**
 * Engagements per view, 0..1, or null when nothing was viewed (a rate of zero views is not a rate).
 *
 * Capped at 1: a view is counted once, the first time someone opens an echo, but a like can come
 * later or from someone who first saw it before the period began, so the raw ratio can pass 100% for
 * a quiet week on an old echo. Over 100% means nothing to a reader.
 */
export function engagementRate(t: InsightTotals): number | null {
  if (t.views <= 0) return null;
  return Math.min(1, engagements(t) / t.views);
}

export type Change =
  | { kind: 'up'; percent: number }
  | { kind: 'down'; percent: number }
  | { kind: 'flat' }
  /** There was nothing in the previous period and there is something now: a percentage would be infinite. */
  | { kind: 'new' };

/** How `current` moved against `previous`, or null when there is no previous period to compare with. */
export function changeFrom(current: number, previous: number | null | undefined): Change | null {
  if (previous == null) return null;
  if (previous === 0) return current === 0 ? { kind: 'flat' } : { kind: 'new' };
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return { kind: 'flat' };
  return percent > 0 ? { kind: 'up', percent } : { kind: 'down', percent: Math.abs(percent) };
}

/** Anything at all in the period: false is the quiet-week state, not the new-account state. */
export function hasActivity(t: InsightTotals): boolean {
  return INSIGHT_METRICS.some(m => t[m] > 0);
}

export function seriesFor(daily: InsightDay[], metric: InsightMetric): number[] {
  return daily.map(d => d[metric]);
}

export interface TrendFacts {
  total: number;
  /** The highest day, the latest if tied; null when every day is zero. */
  peak: { day: string; value: number } | null;
  /** Mean per day over the whole period, to one decimal. */
  average: number;
}

export function trendFacts(daily: InsightDay[], metric: InsightMetric): TrendFacts {
  let total = 0;
  let peak: TrendFacts['peak'] = null;
  for (const d of daily) {
    const v = d[metric];
    total += v;
    if (v > 0 && (peak === null || v >= peak.value)) peak = { day: d.day, value: v };
  }
  return { total, peak, average: daily.length ? Math.round((total / daily.length) * 10) / 10 : 0 };
}

/**
 * The text an echo is listed by: what the author wrote, falling back through the fields the
 * composer fills in, '' when there is none (a bare photo). A leftover placeholder caption counts
 * as none, as it does in the feed.
 */
export function echoLabel(e: Pick<InsightEcho, 'title' | 'prompt' | 'response'>, max = 90): string {
  // Older bare photo and video posts saved the placeholder as the prompt AND the title.
  const raw = [e.prompt, e.title, e.response]
    .map(s => withoutPlaceholderCaption(s).replace(/\s+/g, ' ').trim())
    .find(s => s.length > 0);
  if (!raw) return '';
  return raw.length > max ? `${raw.slice(0, max - 1).trimEnd()}…` : raw;
}

/** 1,234 → "1.2K" where the runtime can say so, the plain number where it cannot. */
export function formatCount(n: number, locale?: string): string {
  const value = Number.isFinite(n) ? n : 0;
  try {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  } catch {
    return String(value);
  }
}

/** 0.1234 → "12%". */
export function formatPercent(ratio: number, locale?: string): string {
  const value = Number.isFinite(ratio) ? ratio : 0;
  try {
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(value);
  } catch {
    return `${Math.round(value * 100)}%`;
  }
}

/** "2026-12-04" → "4 Dec", with no time zone shift: the string is already the person's local day. */
export function formatDay(day: string, locale?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  try {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date);
  } catch {
    return day;
  }
}

export function emptyTotals(): InsightTotals {
  return { ...ZERO };
}
