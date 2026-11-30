/**
 * How far a city's clock is from the user's own, for the world-clock cards ("+5h 30m", "-4h").
 * Worked out from the wall clock Intl reports in each zone, so daylight saving and half-hour zones are right
 * without a table of offsets.
 */

/** Minutes east of UTC that `timezone` is at, at instant `at` (ms). */
export function zoneOffsetMinutes(timezone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value);
  const wallAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return Math.round((wallAsUtc - Math.floor(at / 1000) * 1000) / 60000);
}

/** "Same time", "+5h 30m" or "-4h": the city relative to the device's own zone. */
export function relativeOffsetLabel(timezone: string, at: number, localOffsetMinutes: number = -new Date(at).getTimezoneOffset()): string {
  let diff: number;
  try {
    diff = zoneOffsetMinutes(timezone, at) - localOffsetMinutes;
  } catch {
    return '';
  }
  if (!Number.isFinite(diff)) return '';
  if (diff === 0) return 'Same time';
  const sign = diff > 0 ? '+' : '-';
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h}h${m ? ` ${m}m` : ''}`;
}
