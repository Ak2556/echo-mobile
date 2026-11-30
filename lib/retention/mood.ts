/**
 * The person's latest mood check-in, kept on the device.
 *
 * Only the latest tap is stored (level + time) — no history. What may leave the
 * phone is a coarse tone (see toneUpload), and only with explicit consent.
 */

import { persistDelete, persistGet, persistSet } from '../../store/persist';
import { localDayKey } from './engagementModel';
import {
  type MoodLevel, type MoodReading, type MoodTone, toneForReading,
} from '../notifications/moodCopy';

const LATEST_KEY = 'mood:latest';
const DISMISSED_KEY = 'mood:dismissedDay';
const SHARING_ANSWERED_KEY = 'mood:sharingAnswered';
/** The settings slice persists the tone-sharing switch under this key. */
const SHARING_KEY = 'moodToneSharing';

/**
 * Whether the check-in card should show: not after a tap or a dismissal on the
 * current local day. A mood from last night is still fresh this morning, but the
 * question is asked again on a new day.
 */
export function checkInDue(
  reading: MoodReading | null,
  dismissedDay: string | null,
  now: Date,
): boolean {
  const today = localDayKey(now);
  if (dismissedDay === today) return false;
  if (reading) {
    const at = new Date(reading.at);
    if (!Number.isNaN(at.getTime()) && localDayKey(at) === today) return false;
  }
  return true;
}

/**
 * The two columns written to notification_profiles. Both keys are always
 * present: writing explicit nulls is how a tone that is no longer allowed (or no
 * longer fresh) gets cleared on the server.
 */
export function toneUpload(a: {
  consented: boolean;
  sharing: boolean;
  reading: MoodReading | null;
  now: Date;
}): { mood_tone: MoodTone | null; mood_tone_at: string | null } {
  const tone = a.consented && a.sharing && a.reading ? toneForReading(a.reading, a.now) : null;
  return tone && a.reading
    ? { mood_tone: tone, mood_tone_at: a.reading.at }
    : { mood_tone: null, mood_tone_at: null };
}

export function getMood(): MoodReading | null {
  return persistGet<MoodReading | null>(LATEST_KEY, null);
}

export function recordMood(level: MoodLevel, now: Date = new Date()): MoodReading {
  const reading: MoodReading = { level, at: now.toISOString() };
  persistSet(LATEST_KEY, reading);
  return reading;
}

export function currentTone(now: Date = new Date()): MoodTone | null {
  return toneForReading(getMood(), now);
}

export function isCheckInDue(now: Date = new Date()): boolean {
  return checkInDue(getMood(), persistGet<string | null>(DISMISSED_KEY, null), now);
}

export function dismissCheckInToday(now: Date = new Date()): void {
  persistSet(DISMISSED_KEY, localDayKey(now));
}

export function isToneSharingOn(): boolean {
  return persistGet<boolean>(SHARING_KEY, false);
}

export function hasAnsweredSharing(): boolean {
  return persistGet<boolean>(SHARING_ANSWERED_KEY, false);
}

export function markSharingAnswered(): void {
  persistSet(SHARING_ANSWERED_KEY, true);
}

/**
 * Forget the signed-out person's mood and their answer about sharing. These live
 * in device storage, so without this the next account on a shared phone would
 * inherit both: a tone derived from someone else's tap, uploaded under their id,
 * on consent they never gave.
 */
export function clearMoodData(): void {
  persistDelete(LATEST_KEY);
  persistDelete(DISMISSED_KEY);
  persistDelete(SHARING_ANSWERED_KEY);
  persistSet(SHARING_KEY, false);
}
