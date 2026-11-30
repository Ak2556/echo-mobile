import { localDayKey, shiftDayKey } from '../core/localDate';
import { parseVoiceTask, type AlarmTime } from './voiceTask';
import type { TaskRepeat } from './tasks';

/**
 * Reads a typed task title the way Todoist and TickTick do: "Call mom tomorrow at 5pm",
 * "Pay rent every month", "Gym every Friday 7am". The day and time words come out of the
 * title and become the due date, the alarm and the repeat.
 *
 * Reuses the spoken-task parser for days and times. A title with nothing recognisable in
 * it comes back untouched, with `matched` false, so "Night shift" stays "Night shift".
 */

export interface TaskInput {
  title: string;
  /** Local day, "YYYY-MM-DD". Only meaningful when `matched`. */
  due: string;
  alarmTime: AlarmTime | null;
  /** The other am/pm reading when none was typed. */
  alternative: AlarmTime | null;
  repeat?: TaskRepeat;
  /** Anything was recognised and removed from the title. */
  matched: boolean;
  /** A day (not just a time) was typed, so `due` is the user's choice and not today by default. */
  hadDay: boolean;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const SHORT = '(?:mon|tues?|wed|thur?s?|fri|sat|sun)';
const DAY_NAME = `(?:${WEEKDAYS.join('|')}|${SHORT}(?=\\s|$|[.,]))`;

const EVERY_WEEKDAY_NAME = new RegExp(`(?:^|\\s)every\\s+(${DAY_NAME})(?=\\s|$|[.,])`, 'i');
const EVERY_DAY = /(?:^|\s)(?:every\s*day|daily)(?=\s|$|[.,])/i;
const EVERY_WEEKDAYS = /(?:^|\s)(?:every\s+weekday|weekdays)(?=\s|$|[.,])/i;
const EVERY_WEEK = /(?:^|\s)(?:every\s+week|weekly)(?=\s|$|[.,])/i;
const EVERY_MONTH = /(?:^|\s)(?:every\s+month|monthly)(?=\s|$|[.,])/i;
// A bare short name ("sat", "sun") is often a word; it only counts after on / next.
const PLAIN_DAY = new RegExp(`(?:^|\\s)(?:(?:on|next)\\s+(${DAY_NAME})|(${WEEKDAYS.join('|')}))(?=\\s|$|[.,])`, 'i');

function weekdayIndex(name: string): number {
  const n = name.toLowerCase();
  return WEEKDAYS.findIndex(w => w.startsWith(n.slice(0, 3)));
}

/** The next given weekday strictly after `today`. */
function nextWeekday(index: number, now: Date): string {
  const today = localDayKey(now);
  const diff = (index - now.getDay() + 7) % 7 || 7;
  return shiftDayKey(today, diff);
}

export function parseTaskInput(raw: string, now: Date = new Date()): TaskInput {
  const original = raw.trim();
  let text = ` ${original} `;
  let repeat: TaskRepeat | undefined;
  let weekday: number | null = null;

  const everyName = text.match(EVERY_WEEKDAY_NAME);
  if (everyName) {
    repeat = 'weekly';
    weekday = weekdayIndex(everyName[1]);
    text = text.replace(EVERY_WEEKDAY_NAME, ' ');
  } else if (EVERY_WEEKDAYS.test(text)) {
    repeat = 'weekdays';
    text = text.replace(EVERY_WEEKDAYS, ' ');
  } else if (EVERY_DAY.test(text)) {
    repeat = 'daily';
    text = text.replace(EVERY_DAY, ' ');
  } else if (EVERY_WEEK.test(text)) {
    repeat = 'weekly';
    text = text.replace(EVERY_WEEK, ' ');
  } else if (EVERY_MONTH.test(text)) {
    repeat = 'monthly';
    text = text.replace(EVERY_MONTH, ' ');
  }

  if (weekday === null) {
    const plain = text.match(PLAIN_DAY);
    if (plain) {
      weekday = weekdayIndex(plain[1] ?? plain[2]);
      text = text.replace(PLAIN_DAY, ' ');
    }
  }

  const spoken = parseVoiceTask(text.trim() || original, now);
  const matched = !!repeat || weekday !== null || spoken.hadDay || !!spoken.alarmTime;
  if (!matched) {
    return { title: original, due: localDayKey(now), alarmTime: null, alternative: null, matched: false, hadDay: false };
  }

  let due = spoken.due;
  if (weekday !== null && !spoken.hadDay) due = nextWeekday(weekday, now);
  return {
    title: spoken.title || original,
    due,
    alarmTime: spoken.alarmTime,
    alternative: spoken.alternative,
    repeat,
    matched: true,
    hadDay: spoken.hadDay || weekday !== null,
  };
}
