import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { supabase } from '../supabase';
import { track } from '../core/analytics';
import { captureException } from '../core/monitoring';
import { persistGet, persistSet } from '../../store/persist';
import { registerNotificationChannels } from './channels';
import { registerNotificationCategories } from './categories';
import { isChatOpen } from './activeChat';
import { recordPushOffer, shouldOfferPush, type PushOfferHistory } from '../retention/pushPromptPolicy';
import {
  initialRegState,
  isNetworkError,
  nextRetryDelay,
  pushResult,
  recordAttempt,
  sanitizeForReport,
  shouldAttemptRegistration,
  type PushRegState,
  type PushRegisterResult,
  type PushTrigger,
} from './pushRegistration';

export type { PushRegisterReason, PushRegisterResult } from './pushRegistration';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      // The thread you are already in does not need a banner, chime and badge
      // for a message you are looking at.
      const quiet = isChatOpen(notification.request.content.data);
      return {
        shouldShowBanner: !quiet,
        shouldShowList: !quiet,
        shouldPlaySound: !quiet,
        shouldSetBadge: !quiet,
      };
    },
  });
}

export async function getPushPermissionStatus(): Promise<Notifications.PermissionStatus> {
  if (Platform.OS === 'web') return Notifications.PermissionStatus.UNDETERMINED;
  const { status } = await Notifications.getPermissionsAsync();
  return status;
}

export async function requestPushPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  await initNotificationSurface();

  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;

  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

/**
 * What this process knows about registering this device, for one account at a
 * time (a different account starts afresh). Every route to registering goes
 * through registerForPush, so launch, coming back to the app, the Settings switch
 * and the permission prompts all feed the same record.
 */
let regState: PushRegState = initialRegState(null);
let inFlight: Promise<PushRegisterResult> | null = null;
let inFlightSince = 0;
/** Counts the times what was learned was thrown away, so an attempt that began before one can tell. */
let epoch = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** An attempt still running after this long is taken to be stuck, and no longer shared. */
const PUSH_ATTEMPT_STALE_MS = 90000;
/** Failures already sent to the crash reporter this run, so one broken phone is one report, not one per launch. */
const reported = new Set<string>();

/**
 * Send a failure to the crash reporter once per run per cause, with the message
 * cleaned of anything that identifies a person or a device, and without the
 * ones that only mean the phone is offline. An error the database answered with a
 * code is not the connection's fault whatever its words say ("canceling statement
 * due to statement timeout" reads like a lost connection), so those are reported.
 *
 * What is sent is a fresh error carrying only the cleaned message: the original's
 * stack repeats its message, and its message is where a token or an address would be.
 */
function report(source: string, stage: string, error: unknown, code?: string): void {
  try {
    if (!code && isNetworkError(error)) return;
    const key = `${source}:${stage}:${code ?? ''}`;
    if (reported.has(key)) return;
    reported.add(key);
    const raw = error as { message?: unknown; name?: unknown } | null;
    const safe = new Error(sanitizeForReport(typeof raw?.message === 'string' ? raw.message : String(error)));
    if (typeof raw?.name === 'string') safe.name = raw.name;
    captureException(safe, { tags: { source, stage, ...(code ? { code } : {}) } });
  } catch {
    // Reporting a failure must never be what breaks registering.
  }
}

/** An analytics call is never what decides whether a device is registered. */
function trackSafe(...args: Parameters<typeof track>): void {
  try {
    track(...args);
  } catch {
    // Dropped: it is only a count.
  }
}

async function currentUserId(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** One pass at registering this device, from the permission to the saved token. Never throws. */
async function register(): Promise<PushRegisterResult> {
  let granted: boolean;
  try {
    granted = await requestPushPermission();
  } catch (e) {
    report('push_register', 'permission', e);
    return pushResult('permission_error');
  }
  if (!granted) {
    trackSafe('push_permission_denied', { source: 'os_prompt' });
    return pushResult('denied');
  }

  const projectId =
    (Constants?.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ??
    (Constants as any)?.easConfig?.projectId;
  if (!projectId) {
    // A build with no project id can never get a token, whatever the person does.
    // eslint-disable-next-line no-console
    console.warn('[push] no EAS projectId — skipping push token fetch');
    report('push_register', 'no_project', new Error('no EAS project id in this build'));
    return pushResult('no_project');
  }

  let token: string;
  try {
    token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (e) {
    // The permission is on; it is the token that could not be had. That is not "denied".
    report('push_register', 'token', e);
    return pushResult('token_failed');
  }

  const userId = await currentUserId();
  if (!userId) return pushResult('no_session', { token });

  const saved = await saveToken(userId, token);
  if (!saved.ok) return pushResult('save_failed', { token, code: saved.code });

  trackSafe('push_permission_granted', { source: 'os_prompt' });
  return pushResult('ok', { token });
}

/**
 * Register this device for push: ask for the permission if it has not been asked
 * for, fetch the token, put it on the signed-in account.
 *
 * The answer says which of those happened (see PushRegisterResult). `granted` is
 * the OS permission and nothing else; `registered` is whether the token is on
 * file. A failure that another attempt could fix is retried while the app stays
 * open, and again when it comes back to the front (see registerPushAndStoreToken).
 */
export async function registerForPush(): Promise<PushRegisterResult> {
  // There is no push on web, and requestPushPermission() already returns false
  // there — but falling through to that would report a `push_permission_denied`
  // for a user who was never asked, in every one of this function's call sites.
  if (Platform.OS === 'web') return pushResult('web');
  // Callers that arrive while one is running share it, but not for ever: React
  // Native's HTTP client has no timeout, so a request on a dead connection can
  // hang, and every later caller would hang with it.
  if (inFlight && Date.now() - inFlightSince < PUSH_ATTEMPT_STALE_MS) return inFlight;

  const attempt = (async () => {
    const startedIn = epoch;
    let result: PushRegisterResult;
    try {
      result = await register();
    } catch (e) {
      report('push_register', 'unexpected', e);
      result = pushResult('token_failed');
    }
    const userId = await currentUserId();
    // If notifications were turned off or the account signed out while this ran, what it
    // learned is about a device that is no longer registered, and must not arm a retry.
    if (epoch === startedIn) {
      regState = recordAttempt(regState, userId, result, Date.now());
      scheduleRetry(userId, result);
    }
    return result;
  })();
  inFlight = attempt;
  inFlightSince = Date.now();
  // Whoever finishes last must not clear a newer attempt's place.
  const clear = () => { if (inFlight === attempt) inFlight = null; };
  void attempt.then(clear, clear);
  return attempt;
}

function scheduleRetry(userId: string | null, result: PushRegisterResult): void {
  cancelPushRetry();
  if (!userId) return;
  const delay = nextRetryDelay(result, regState.failures);
  if (delay === null) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void registerPushAndStoreToken(userId, 'retry');
  }, delay);
}

/** Stop a retry that is waiting. For when the screen that would have wanted it is gone. */
export function cancelPushRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

/** Forget what was learned about this device: someone signed out or turned notifications off. */
function resetPushRegistration(): void {
  cancelPushRetry();
  regState = initialRegState(null);
  epoch += 1;
}

/**
 * Stop notifications for *this device*.
 *
 * Deleting every row for the account would be the easy version and the wrong
 * one: signing out on a tablet would silence the user's phone too. The token is
 * remembered on disk precisely so this still works after a restart, when
 * nothing is left in memory to identify the device by.
 */
export async function clearPushToken(): Promise<void> {
  // Whatever was learned about registering is about a device that is no longer registered.
  resetPushRegistration();
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user?.id) return;

    const token = knownToken();
    if (token) {
      await supabase.from('push_tokens').delete().eq('token', token).eq('user_id', session.user.id);
    }
    persistSet(TOKEN_KEY, '');

    // Legacy column: it holds one token for the whole account, so there is no
    // per-device version of clearing it.
    await supabase.from('profiles').update({ push_token: null }).eq('id', session.user.id);
  } catch {
  }
}

const OFFER_KEY = 'push:prePromptOffers';

/**
 * Whether the push pre-prompt may be shown right now on this install. Every
 * call site asks here, so a user who declined after their first Echo is not
 * asked again on the home screen the same afternoon.
 */
export async function mayOfferPush(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const status = await getPushPermissionStatus();
  return shouldOfferPush(status, persistGet<PushOfferHistory>(OFFER_KEY, { count: 0, lastAt: 0 }), Date.now());
}

/** Count a showing when the sheet appears, not when it is answered — a user who kills the app mid-sheet was still asked. */
export function notePushOffered(): void {
  persistSet(OFFER_KEY, recordPushOffer(persistGet<PushOfferHistory>(OFFER_KEY, { count: 0, lastAt: 0 }), Date.now()));
}

/** Remembered across restarts so sign-out can identify this device. */
const TOKEN_KEY = 'push:lastToken';

function knownToken(): string | null {
  const stored = persistGet<string>(TOKEN_KEY, '');
  return stored ? stored : null;
}

/**
 * Record this device's token against the account.
 *
 * Both tables are written on purpose. `push_tokens` is the real store, one row
 * per device. `profiles.push_token` is kept in step because the older installs
 * still out there read and write only that column, and two edge functions
 * (daily-question-push, personalized-fanout) still select from it. It can be
 * dropped once those are moved over.
 *
 * The legacy column is written even when the new table refuses the row: the
 * server still reads it, so a device can keep receiving through it while the
 * real store is sorted out. Whether the real store took the token is what the
 * answer says.
 */
async function saveToken(userId: string, token: string): Promise<{ ok: true } | { ok: false; code?: string }> {
  persistSet(TOKEN_KEY, token);

  let outcome: { ok: true } | { ok: false; code?: string } = { ok: true };
  try {
    const { error } = await supabase
      .from('push_tokens')
      .upsert(
        { token, user_id: userId, platform: Platform.OS, last_seen_at: new Date().toISOString() },
        { onConflict: 'token' },
      );
    if (error) {
      // PostgREST puts the SQLSTATE in `code`; a fetch that never reached it leaves it empty.
      const code = typeof error.code === 'string' && error.code ? error.code : undefined;
      report('push_token_save', 'upsert', error, code);
      outcome = { ok: false, ...(code ? { code } : {}) };
    }
  } catch (e) {
    report('push_token_save', 'upsert', e);
    outcome = { ok: false };
  }

  try {
    const { error: legacyError } = await supabase
      .from('profiles')
      .update({ push_token: token })
      .eq('id', userId);
    if (legacyError && !legacyError.message.includes('not found')) {
      report('push_token_save_legacy', 'update', legacyError, legacyError.code || undefined);
    }
  } catch (e) {
    report('push_token_save_legacy', 'update', e);
  }
  return outcome;
}

/**
 * Keep this device's token on file, without ever prompting.
 *
 * Expo push tokens rotate — on reinstall, on restore to a new device, and at
 * the OS's discretion. Nothing here used to run at startup, so a rotated token
 * left the account pointing at an address that no longer resolved and
 * notifications stopped with no error anywhere. Only runs when permission is
 * already granted, so it can never turn into a surprise permission dialog.
 *
 * `launch` is a session becoming ready; `foreground` is the app coming back to
 * the front, which picks up a registration that failed in the background or a
 * permission switched on in the system settings; `retry` is its own timer. How
 * often each may go is shouldAttemptRegistration's to say, and if that cannot
 * be worked out the answer is "register": a device without a token is worse
 * than one that registers twice.
 */
export async function registerPushAndStoreToken(
  userId: string | null | undefined,
  trigger: PushTrigger = 'launch',
  opts: { notificationsEnabled?: boolean } = {},
): Promise<void> {
  if (!userId) return;

  // If the permission cannot be read, do nothing: going on regardless could reach the
  // prompt this function promises never to show.
  let granted = false;
  try {
    granted = (await getPushPermissionStatus()) === 'granted';
  } catch (e) {
    report('push_register', 'permission_status', e);
  }
  if (!granted) return;

  let attempt = true;
  try {
    attempt = shouldAttemptRegistration({
      state: regState,
      userId,
      trigger,
      now: Date.now(),
      notificationsEnabled: opts.notificationsEnabled,
    });
  } catch (e) {
    report('push_register', 'guard', e);
  }
  if (attempt) await registerForPush();
}

/**
 * Register the channels and actions the OS draws notifications with.
 *
 * Safe to call before permission is granted and safe to call repeatedly — both
 * halves are idempotent — so this runs at startup rather than waiting for the
 * permission prompt. It has to: a category is matched by id at delivery time,
 * so a Reply button only appears if the category was registered *before* the
 * notification arrived.
 *
 * Until this shipped, nothing set a `channelId` anywhere, which means every
 * Echo notification has been landing on expo-notifications' own fallback
 * channel (`expo_notifications_fallback_notification_channel`) and the "default"
 * channel this used to create was never used by anything.
 */
export async function initNotificationSurface(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await Promise.all([registerNotificationChannels(), registerNotificationCategories()]);
  } catch (e) {
    // A missing Reply button is not worth a failed startup.
    captureException(e, { tags: { source: 'notification_surface_init' } });
  }
}
