/**
 * What registering a device for push can end in, and when to try again.
 *
 * Pure on purpose: no React Native, no Expo, no clock of its own. lib/notifications/push.ts
 * does the registering and keeps the one mutable copy of PushRegState; everything
 * that decides lives here, where it can be tested without a phone.
 *
 * Registering used to answer only "granted or not". A token that could not be
 * fetched and a permission that was really off both came back as `granted: false`,
 * so Settings said "Notifications permission denied" to someone who had allowed
 * them, a token that could not be saved came back as a success, and nothing tried
 * again until the next launch. Each of those is now its own reason.
 */

export type PushRegisterReason =
  /** This device's token is on file for the signed-in account. */
  | 'ok'
  /** There is no push on web. */
  | 'web'
  /** The OS permission is off. */
  | 'denied'
  /** The OS would not say whether the permission is on. */
  | 'permission_error'
  /** This build carries no EAS project id, so no token can be asked for. */
  | 'no_project'
  /** Expo or the device's push service did not hand out a token. */
  | 'token_failed'
  /** Nobody is signed in, so there is no account to put the token on. */
  | 'no_session'
  /** There is a token and an account, and writing the one to the other failed. */
  | 'save_failed';

export interface PushRegisterResult {
  token: string | null;
  /** The OS permission is on. This is not the same as being registered. */
  granted: boolean;
  /** This device's token is on file for the signed-in account. */
  registered: boolean;
  reason: PushRegisterReason;
  /** The database's error code, when that is what failed. */
  code?: string;
}

export function pushResult(
  reason: PushRegisterReason,
  extra: { token?: string | null; code?: string } = {},
): PushRegisterResult {
  return {
    token: extra.token ?? null,
    granted: reason !== 'web' && reason !== 'denied' && reason !== 'permission_error',
    registered: reason === 'ok',
    reason,
    ...(extra.code ? { code: extra.code } : {}),
  };
}

/** Postgres: the row-level-security policy refused the write. Trying again will not change that. */
const CODE_RLS_REFUSED = '42501';
/** Postgres: a trigger raised an error. Here that is the hourly limit on token writes. */
const CODE_RATE_LIMITED = 'P0001';

/** When a failed registration is tried again while the app stays open: 30 s, 2 min, 10 min, then it waits for the next foreground. */
export const PUSH_RETRY_DELAYS_MS: readonly number[] = [30000, 120000, 600000];

/** A launch or a return to the app is not acted on twice within this: React effects can fire in a burst. A retry timer has already waited and is not held to it. */
export const PUSH_MIN_GAP_MS = 30000;

/** Coming back to the app re-checks at most this often. */
export const PUSH_FOREGROUND_MIN_GAP_MS = 10 * 60000;

/** A registration that worked is not repeated on a foreground for this long. */
export const PUSH_REFRESH_AFTER_OK_MS = 12 * 60 * 60000;

/** The database allows 60 token writes an hour per account; after hitting it, wait out the hour. */
export const PUSH_RATE_LIMIT_BACKOFF_MS = 60 * 60000;

export type PushTrigger = 'launch' | 'foreground' | 'retry';

export interface PushRegState {
  /** The account this describes. A different account starts from nothing. */
  userId: string | null;
  lastAttemptAt: number;
  lastOkAt: number;
  /** Nothing is attempted before this, whatever the trigger. */
  notBefore: number;
  /** Failures in a row that a later attempt could fix. */
  failures: number;
}

export function initialRegState(userId: string | null): PushRegState {
  return { userId, lastAttemptAt: 0, lastOkAt: 0, notBefore: 0, failures: 0 };
}

/** Whether another attempt could turn this result into a success. */
export function isRetryable(result: PushRegisterResult): boolean {
  switch (result.reason) {
    case 'token_failed':
    case 'permission_error':
      return true;
    case 'save_failed':
      return result.code !== CODE_RLS_REFUSED && result.code !== CODE_RATE_LIMITED;
    default:
      return false;
  }
}

/** The state after an attempt. */
export function recordAttempt(state: PushRegState, userId: string | null, result: PushRegisterResult, now: number): PushRegState {
  const base = state.userId === userId ? state : initialRegState(userId);
  if (result.registered) return { ...base, lastAttemptAt: now, lastOkAt: now, notBefore: 0, failures: 0 };
  const rateLimited = result.reason === 'save_failed' && result.code === CODE_RATE_LIMITED;
  return {
    ...base,
    lastAttemptAt: now,
    notBefore: rateLimited ? now + PUSH_RATE_LIMIT_BACKOFF_MS : base.notBefore,
    failures: isRetryable(result) ? base.failures + 1 : 0,
  };
}

/** How long to wait before the next attempt while the app stays open, or null for "not on a timer". */
export function nextRetryDelay(result: PushRegisterResult, failures: number): number | null {
  if (!isRetryable(result)) return null;
  const i = failures - 1;
  return i >= 0 && i < PUSH_RETRY_DELAYS_MS.length ? PUSH_RETRY_DELAYS_MS[i] : null;
}

/**
 * Whether to try registering now.
 *
 * `retry` is a timer that has already waited. `launch` is a session becoming
 * ready. `foreground` is the app coming back to the front: it exists so that a
 * registration that failed in the background, or a permission switched on in the
 * system settings, is picked up without waiting for a cold start. It stays out of
 * the way of someone who has turned notifications off in the app, and of an
 * account that registered recently and has nothing to fix.
 */
export function shouldAttemptRegistration(input: {
  state: PushRegState;
  userId: string;
  trigger: PushTrigger;
  now: number;
  notificationsEnabled?: boolean;
}): boolean {
  const s = input.state.userId === input.userId ? input.state : initialRegState(input.userId);
  if (input.now < s.notBefore) return false;
  if (input.trigger === 'retry') return true;
  if (input.now - s.lastAttemptAt < PUSH_MIN_GAP_MS) return false;
  if (input.trigger === 'launch') return true;

  if (input.notificationsEnabled === false) return false;
  if (input.now - s.lastAttemptAt < PUSH_FOREGROUND_MIN_GAP_MS) return false;
  if (s.failures === 0 && s.lastOkAt > 0 && input.now - s.lastOkAt < PUSH_REFRESH_AFTER_OK_MS) return false;
  return true;
}

/** What a notifications switch should do with the answer. */
export interface ToggleOutcome {
  /** What the switch should read afterwards. */
  enabled: boolean;
  message: string;
  action: string;
}

/**
 * The words and the switch position for a person who has just turned
 * notifications on. A permission that is off and a device that could not be
 * registered are different problems with different fixes, so they get different
 * messages, and a retry is only promised where one is coming.
 */
export function toggleOutcome(result: PushRegisterResult): ToggleOutcome {
  switch (result.reason) {
    case 'ok':
    case 'no_session':
      return { enabled: true, message: 'Push notifications enabled', action: 'Done' };
    case 'web':
    case 'denied':
      return { enabled: false, message: 'Notifications permission denied', action: '' };
    case 'permission_error':
      return { enabled: false, message: 'Could not check the notification permission. Try again.', action: '' };
    default:
      return isRetryable(result)
        ? { enabled: true, message: 'Notifications are allowed, but this device is not registered yet. We will keep trying.', action: '' }
        : { enabled: true, message: 'Notifications are allowed, but this device could not be registered.', action: '' };
  }
}

/** True for a failure that is the connection's fault, not worth a report. */
export function isNetworkError(error: unknown): boolean {
  let text = '';
  try {
    const e = error as { message?: unknown } | null;
    text = typeof e?.message === 'string' ? e.message : String(error);
  } catch {
    return false;
  }
  return /network request failed|failed to fetch|timed? ?out|timeout|offline|enotfound|econnreset|econnrefused|unable to resolve host|service_not_available/i.test(text);
}

/**
 * An error message that can go to a crash reporter. The push token is an address
 * anyone could send to, an FCM token is longer and secret, and a user id says whose
 * phone it was; none of them belongs in a report, and none of them is needed to
 * know that the token fetch failed. An unbroken run of 64 or more token characters
 * is taken for a device token (they run to about 160); anything shorter stays, so
 * a database's own words (`rate_limit_exceeded:push_token_hour:60:900`) are still
 * readable.
 */
export function sanitizeForReport(text: string): string {
  return text
    .replace(/Expo(?:nent)?PushToken\[[^\]]*\]/gi, 'ExponentPushToken[redacted]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/[A-Za-z0-9_:+/=-]{64,}/g, '[redacted]')
    .slice(0, 200);
}
