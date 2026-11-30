/**
 * Randomized planning of the next few days of nudges.
 *
 * Pure: every source of randomness is injected so the rules can be tested
 * exactly. Replaces a repeating daily trigger, which fired one fixed line at one
 * fixed minute for as long as the app went unopened.
 *
 * Variety comes from three places: the minute within the learned hour (jitter),
 * whether a given day fires at all (some silence reads as more human and cuts
 * fatigue), and — elsewhere — which line is drawn.
 */

import type { MoodTone } from '../notifications/moodCopy';
import { type NudgePolicy, isQuietHour } from './engagementModel';

export const HORIZON_DAYS = 3;
export const JITTER_MINUTES = 45;
export const SKIP_DAY_PROB = 0.15;

export interface PlannedSlot {
  at: Date;
  /** 0 = today, 1 = tomorrow, … */
  dayOffset: number;
}

/**
 * `hour:00` on `day`, moved by up to ±JITTER_MINUTES. If the jittered time lands
 * in quiet hours (or off the day) the whole hour is used instead — the caller
 * only passes hours that are themselves outside quiet hours.
 */
export function jitterTime(day: Date, hour: number, rand: () => number, policy: NudgePolicy): Date {
  const base = new Date(day);
  base.setHours(hour, 0, 0, 0);
  const offset = Math.round((rand() * 2 - 1) * JITTER_MINUTES);
  const jittered = new Date(base.getTime() + offset * 60_000);
  if (isQuietHour(jittered.getHours(), policy) || jittered.getDate() !== base.getDate()) return base;
  return jittered;
}

/** A slot this close to now would be in the past by the time the OS sees it. */
const MIN_LEAD_MS = 60_000;

export function planSlots(input: {
  hours: number[];
  tone: MoodTone | null;
  policy: NudgePolicy;
  now: Date;
  rand: () => number;
  hasLiveSignal: boolean;
}): PlannedSlot[] {
  const { hours, tone, policy, now, rand, hasLiveSignal } = input;
  if (hours.length === 0) return [];

  // Decide every day's skip first, so the order of random draws is fixed.
  const skipped = Array.from({ length: HORIZON_DAYS }, () => rand() < SKIP_DAY_PROB);
  const dayHours = tone === 'gentle' ? hours.slice(0, 1) : hours;
  const cutoff = now.getTime() + MIN_LEAD_MS;

  const perDay: Date[][] = [];
  for (let d = 0; d < HORIZON_DAYS; d++) {
    const day = new Date(now);
    day.setDate(day.getDate() + d);
    day.setHours(0, 0, 0, 0);
    perDay.push(
      dayHours.map(h => jitterTime(day, h, rand, policy)).filter(t => t.getTime() > cutoff),
    );
  }

  // A live reason (streak at risk, unanswered daily question) protects today,
  // except on a gentle day, where those lines are suppressed anyway.
  const protectedDay = (d: number) => d === 0 && hasLiveSignal && tone !== 'gentle';
  let kept = perDay.map((_, d) => d).filter(d => !skipped[d] || protectedDay(d));

  // Never let randomness leave the schedule empty while something could fire.
  if (kept.every(d => perDay[d].length === 0)) {
    const first = perDay.findIndex(slots => slots.length > 0);
    kept = first === -1 ? [] : [first];
  }

  return kept
    .flatMap(d => perDay[d].map(at => ({ at, dayOffset: d })))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}
