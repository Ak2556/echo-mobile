/**
 * Local calendar-day helpers.
 *
 * Activity that belongs to the *user's* day — habit/pomodoro/fitness streaks,
 * "today" totals, task due dates — must key off the user's LOCAL midnight, not
 * UTC. Using `new Date().toISOString().slice(0,10)` (UTC) rolls the day over at
 * the wrong moment and silently breaks streaks for anyone far from UTC.
 *
 * NOTE: the daily-question domain (lib/retention/dailyStreak.ts, fetchTodaysDailyQuestion)
 * deliberately stays on UTC to match how questions are keyed by `active_date` —
 * do NOT swap those to local.
 */

/** YYYY-MM-DD for a Date in the device's local timezone. */
export function localDayKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** The local day `n` days from `key` (YYYY-MM-DD). Anchored at local noon so
 *  DST transitions can't nudge it across a boundary. */
export function shiftDayKey(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
}

/**
 * The local day (YYYY-MM-DD) an ISO timestamp falls on. Not `iso.slice(0, 10)`: that is the UTC day, so
 * something logged at 1 am in India belongs to yesterday and something at 8 pm in New York to tomorrow.
 * A bare day key is returned as it is (parsing one as a timestamp would shift it by the UTC offset).
 */
export function localDayKeyOfIso(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : localDayKey(d);
}
