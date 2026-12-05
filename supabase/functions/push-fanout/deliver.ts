// What a notification row becomes on the recipient's devices: preferences,
// the daily cap, copy, routing data, and one send per device.
//
// Shared by the push-fanout endpoint and the job worker, so both deliver the
// same way. Lookup failures throw (the caller retries); decisions not to push
// return { skipped } and write one `push_skip` log line saying why; a send
// returns every ticket's outcome.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { pushBody, pushTitle } from './copy.ts';
import { pruneDeadTokens, sendToExpo, tokensByUser } from '../_shared/expoPush.ts';
import type { TicketOutcome } from '../_shared/expoTickets.ts';
// Shared with the app so the channel/category ids can never drift apart: the
// client registers exactly what this stamps. See lib/notifications/routing.ts.
import {
  BYPASS_CAP_KINDS,
  DAILY_PUSH_CAP,
  FRIEND_POST_PUSH_CAP,
  allowsKind,
  bypassesDailyCap,
  capDayStart,
  capDecision,
  categoryForKind,
  channelForKind,
  mutedKinds,
  priorityForKind,
  type CapDecision,
  type CapRow,
} from '../../../lib/notifications/routing.ts';

export interface PushNotification {
  /** The notifications row. Absent on the old endpoint, which then goes without the daily cap. */
  id?: string;
  /** When the row was created; the cap counts the UTC day it falls in. */
  created_at?: string;
  user_id: string;
  type: string;
  target_id?: string | null;
  target_kind?: string | null;
  actor_id?: string | null;
  preview?: string | null;
}

/** Why a push was not sent, in the words the `push_skip` log line and the runbook use. */
export const SKIP_NO_PROFILE = 'no profile';
export const SKIP_NO_TOKEN = 'no token';
export const SKIP_MUTED = 'muted by user preference';
export const SKIP_CAP = 'daily cap';

/** Numbers and flags that explain a skip. Never an id of the recipient. */
export type SkipDetail = Record<string, string | number | boolean>;

export type DeliveryResult = { skipped: string; detail?: SkipDetail } | { outcome: TicketOutcome };

/**
 * The line written for a push this function decides not to send, so "I allowed
 * notifications and get nothing" can be answered from the edge logs by notification
 * id. It carries the kind and the numbers behind the decision, and never who the
 * recipient is. (A push dropped as stale, for a row that is gone, or refused by
 * Expo is decided or reported elsewhere and does not write one.)
 */
export function skipLogLine(reason: string, body: { id?: string; type?: string }, detail?: SkipDetail): string {
  return 'push_skip ' + JSON.stringify({ reason, kind: body.type ?? null, notification_id: body.id ?? null, ...detail });
}

/**
 * A post by someone with ten thousand followers is ten thousand jobs in a minute,
 * most of them skips for people with no device, and Supabase drops log lines past
 * a rate limit. So a worker writes at most this many `push_skip` lines in each
 * window, and says how many it left out when the window ends. The extra read that
 * explains a "no token" is only made for a line that will be written.
 */
export const SKIP_LOG_BURST = 30;
const SKIP_LOG_WINDOW_MS = 10000;
let skipLogWindowStart = 0;
let skipLogged = 0;
let skipSuppressed = 0;

/** Whether the next skip may write its line. Starts and closes windows. */
function takeSkipLogSlot(): boolean {
  const now = Date.now();
  if (now - skipLogWindowStart >= SKIP_LOG_WINDOW_MS) {
    if (skipSuppressed > 0) {
      try { console.log('push_skip_suppressed ' + JSON.stringify({ count: skipSuppressed })); } catch { /* a log line never decides a push */ }
    }
    skipLogWindowStart = now;
    skipLogged = 0;
    skipSuppressed = 0;
  }
  if (skipLogged < SKIP_LOG_BURST) {
    skipLogged += 1;
    return true;
  }
  skipSuppressed += 1;
  return false;
}

/** For tests: forget the window, so one test's lines do not use up the next one's. */
export function resetSkipLog(): void {
  skipLogWindowStart = 0;
  skipLogged = 0;
  skipSuppressed = 0;
}

/** A Postgres error code and the start of its message: enough to search for, too little to leak a value. */
function describeError(e: unknown): string {
  try {
    const err = e as { code?: unknown; message?: unknown } | null;
    const code = typeof err?.code === 'string' ? err.code : 'none';
    const message = typeof err?.message === 'string' ? err.message : String(e);
    return `${code}: ${message.slice(0, 120)}`;
  } catch {
    return 'unreadable error';
  }
}

/** A list of kinds as PostgREST wants it for `not in`: ("dm","appeal_resolved",...). */
const inList = (kinds: readonly string[]) => '(' + kinds.map((k) => `"${k}"`).join(',') + ')';

/**
 * Ask the cap about this notification, from what the recipient has been let through
 * today (the UTC day it was created in). Two small queries, oldest first, run
 * together: the first DAILY_PUSH_CAP rows of every kind with no share of its own, and
 * the first FRIEND_POST_PUSH_CAP friend posts. Muted kinds and the kinds that bypass
 * the cap are left out of the database's answer, so none of them can use up a limit.
 * That is all the cap can ever need: within a day pushes only add up, so once the
 * first rows have used the day nothing later can change it (see capDecision).
 * Throws on anything it cannot read; the caller treats that as "send".
 */
// deno-lint-ignore no-explicit-any
async function checkDailyCap(db: SupabaseClient<any, any, any>, body: PushNotification, prefs: Record<string, unknown> | null): Promise<CapDecision> {
  const at = Date.parse(String(body.created_at));
  if (!isFinite(at)) throw new Error('created_at is not a date');

  // The upper bound is one millisecond past the row, because Postgres keeps microseconds
  // and a bound at the millisecond would leave out rows made in the same one.
  const today = () => db
    .from('notifications')
    .select('id, type, created_at')
    .eq('user_id', body.user_id)
    .gte('created_at', new Date(capDayStart(at)).toISOString())
    .lt('created_at', new Date(at + 1).toISOString())
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });

  const [others, friends] = await Promise.all([
    today().not('type', 'in', inList([...BYPASS_CAP_KINDS, ...mutedKinds(prefs), 'friend_post'])).limit(DAILY_PUSH_CAP),
    today().eq('type', 'friend_post').limit(FRIEND_POST_PUSH_CAP),
  ]);
  if (others.error) throw others.error;
  if (friends.error) throw friends.error;

  const found = [...(others.data ?? []), ...(friends.data ?? [])] as { id: unknown; type: unknown; created_at: unknown }[];
  const rows: CapRow[] = [];
  for (const r of found) rows.push({ id: String(r.id), type: String(r.type), at: Date.parse(String(r.created_at)) });

  return capDecision({ rows, current: { id: String(body.id), type: body.type, at }, prefs });
}

// deno-lint-ignore no-explicit-any
export async function deliverNotification(db: SupabaseClient<any, any, any>, body: PushNotification): Promise<DeliveryResult> {
  // A skip is a decision, and the log line behind it must never be what changes the decision.
  const skip = (reason: string, detail?: SkipDetail, slot: boolean = takeSkipLogSlot()): DeliveryResult => {
    if (slot) {
      try { console.log(skipLogLine(reason, body, detail)); } catch { /* never let a log line decide a push */ }
    }
    return detail ? { skipped: reason, detail } : { skipped: reason };
  };

  // Load the recipient's devices, prefs and the actor name in parallel.
  // allSettled so a failed actor lookup doesn't abort the notification.
  const [recipientResult, tokensResult, actorResult, unreadResult] = await Promise.allSettled([
    db.from('profiles').select('notification_prefs').eq('id', body.user_id).maybeSingle(),
    // Every device the account is signed in on. This read only
    // profiles.push_token, one column per account, so each new sign-in
    // silenced every other device.
    tokensByUser(db, [body.user_id]),
    body.actor_id
      ? db.from('profiles').select('display_name, username').eq('id', body.actor_id).maybeSingle()
      : Promise.resolve({ data: null as { display_name?: string; username?: string } | null }),
    // Real badge number. This used to be a hardcoded 1, so an iOS home screen
    // read "1" whether the user had one notification waiting or forty, and it
    // never went back down. Served by idx_notifications_user_unread, a partial
    // index on exactly this predicate.
    db
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', body.user_id)
      .is('read_at', null),
  ]);

  // A failed lookup is not an answer: throw, so the caller retries.
  if (recipientResult.status === 'rejected') throw recipientResult.reason;
  if (tokensResult.status === 'rejected') throw tokensResult.reason;
  // supabase-js resolves query errors instead of rejecting; without this a
  // failed profile read looked like "no token" and the push was dropped.
  if (recipientResult.value.error) throw recipientResult.value.error;

  const recipient = recipientResult.value.data;
  const tokens = tokensResult.value.get(body.user_id) ?? [];
  if (!recipient) return skip(SKIP_NO_PROFILE);
  if (tokens.length === 0) {
    // Two very different people look alike from here: one who never registered a
    // device, and one whose devices are all iOS while iOS delivery is switched
    // off (IOS_PUSH_ENABLED). Say which, from the table the tokens live in, but
    // only for a line that will be written: at fan-out most recipients land here.
    // (Tokens kept only in the older profiles.push_token column are not counted.)
    const slot = takeSkipLogSlot();
    let detail: SkipDetail | undefined;
    if (slot) {
      try {
        const { data, error } = await db.from('push_tokens').select('platform').eq('user_id', body.user_id);
        if (!error) {
          const stored = (data ?? []) as { platform: string | null }[];
          detail = { stored: stored.length, ios: stored.filter((t) => t.platform === 'ios').length };
        }
      } catch { /* a diagnostic is never a reason to fail */ }
    }
    return skip(SKIP_NO_TOKEN, detail, slot);
  }

  // The switches in Notification Preferences are enforced here, which is the
  // only place they can be: the decision has to hold for a device that is
  // asleep. The notification row is still written, so the in-app inbox stays
  // complete — turning a kind off silences the buzz, it does not erase the
  // record.
  const prefs = recipient.notification_prefs as Record<string, unknown> | null;
  if (!allowsKind(prefs, body.type)) return skip(SKIP_MUTED);

  // Daily delivery cap: six pushes a UTC day, counted from what the day has let
  // through (see capDecision), not by counting rows. The notification row is already
  // written — the in-app inbox is never capped — so nothing is lost here; it just
  // isn't pushed. Messages and moderation decisions bypass it: those are not
  // engagement.
  //
  // The old endpoint passes no id or time, so there is no day to place it in and it
  // goes without; it exists for manual sends. And a cap that cannot be worked out
  // lets the push through: a failed read must not silence someone, and must not
  // throw either, because every retry of a job that threw would fail the same way.
  if (!bypassesDailyCap(body.type) && body.id && body.created_at) {
    let held: SkipDetail | null = null;
    try {
      const decision = await checkDailyCap(db, body, prefs);
      if (!decision.push) {
        held = {
          sent: decision.sentToday,
          replayed: decision.replayed,
          limited_by: decision.limitedBy ?? 'total',
        };
      }
    } catch (e) {
      console.error('[push-fanout] daily cap check failed, sending anyway:', describeError(e));
    }
    if (held) return skip(SKIP_CAP, held);
  }

  const actorData = actorResult.status === 'fulfilled' ? actorResult.value.data : null;
  const actorName = actorData?.display_name || actorData?.username || 'Someone';
  const title = pushTitle(body.type, actorName, body.preview);
  const message = pushBody(body.type, actorName, body.preview);

  // data payload routes the tap. The client tap handler reads `kind` +
  // `target_id` from here and routes accordingly.
  const category = categoryForKind(body.type);
  const unread = unreadResult.status === 'fulfilled' ? (unreadResult.value.count ?? null) : null;

  const expoPayload = tokens.map((to) => ({
    to,
    title,
    body: message,
    sound: 'default',
    // Omitted rather than guessed when the count query failed — a wrong badge
    // that never clears is worse than no badge.
    ...(unread === null ? {} : { badge: unread }),
    // Android 8+ takes importance, sound and vibration from the channel, not
    // from this payload, so the channel is the only way to let someone mute
    // likes while keeping DMs. Unknown ids are safe: expo-notifications falls
    // back to its own channel rather than dropping the notification, so an
    // install running older JS still gets everything.
    channelId: channelForKind(body.type),
    // Draws the Reply button. Only set on kinds the client will actually act
    // on; a Reply button whose text goes nowhere is worse than no button.
    ...(category ? { categoryId: category } : {}),
    priority: priorityForKind(body.type),
    data: {
      kind: body.type,
      target_id: body.target_id ?? null,
      target_kind: body.target_kind ?? null,
      // Actor is the object of some notifications (e.g. follow has no target_id
      // — the tap should open the follower's profile).
      actor_id: body.actor_id ?? null,
    },
  }));

  // One ticket per device, each with its own status: HTTP 200 from Expo says
  // only that the request was accepted. From 2026-08-11 no FCM credential was
  // assigned, every ticket said InvalidCredentials inside a 200, and the push
  // stack was dead for weeks while reporting success. See _shared/expoTickets.
  const outcome = await sendToExpo(expoPayload);

  // Uninstalled apps and rotated installs. Without pruning, dead tokens stay on
  // file for ever and every later notification pays to deliver nothing.
  await pruneDeadTokens(db, outcome.dead);

  return { outcome };
}
