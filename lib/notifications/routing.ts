/**
 * Where each kind of notification goes, and what it can do.
 *
 * Deliberately dependency-free: the `push-fanout` edge function imports this
 * same file under Deno to stamp `channelId` and `categoryId` on outgoing
 * pushes, while the app imports it to register the matching channels and
 * actions. Two copies of this map would drift, and the failure would be quiet —
 * a Reply button on a notification whose kind the client refuses to reply to,
 * or a push addressed to a channel the app never created.
 *
 * Anything imported here has to work in both runtimes, so: nothing.
 */

export const CHANNEL_MESSAGES = 'messages';
export const CHANNEL_SOCIAL = 'social';
export const CHANNEL_DAILY = 'daily';
export const CHANNEL_SYSTEM = 'system';

export const CATEGORY_DM = 'echo.dm';
export const CATEGORY_COMMENT = 'echo.comment';
export const ACTION_REPLY = 'echo.reply';

/**
 * Kinds where a typed reply makes sense.
 *
 * Deliberately narrow. "Someone liked your echo" could technically accept a
 * comment on your own post, but nobody means that when they type into a like
 * notification, and posting it publicly would be a nasty surprise.
 */
export const COMMENTABLE_KINDS = ['comment', 'mention', 'quote'];

/**
 * Which Android channel a push of this `kind` belongs in. Unknown kinds land in
 * social — the quietest channel a stranger's action can reach.
 */
export function channelForKind(kind: string | null | undefined): string {
  switch (kind) {
    case 'dm':
      return CHANNEL_MESSAGES;

    case 'daily_question':
    case 'daily_react':
    case 'friend_answer':
    case 'personal_nudge':
      return CHANNEL_DAILY;

    case 'appeal_resolved':
    case 'content_removed':
    case 'report_urgent':
    case 'rules_reminder':
      return CHANNEL_SYSTEM;

    default:
      return CHANNEL_SOCIAL;
  }
}

/** The category to stamp on an outgoing push, or null when it takes no reply. */
export function categoryForKind(kind: string | null | undefined): string | null {
  if (kind === 'dm') return CATEGORY_DM;
  if (typeof kind === 'string' && COMMENTABLE_KINDS.indexOf(kind) !== -1) return CATEGORY_COMMENT;
  return null;
}

/**
 * The FCM/APNs delivery priority a push goes out with unless its kind is listed
 * in NORMAL_PRIORITY_KINDS.
 *
 * Normal priority used to be the default, with high for four kinds only. Android
 * holds a normal-priority message back while the phone is in Doze or battery
 * saving, for minutes or for hours, so a like, a comment or a friend's post could
 * arrive long after the fact, or look as if it never came at all. That is what
 * people described as "I allowed notifications and get nothing". The daily cap
 * below bounds how many of these a person's activity can send, which is what
 * keeps this from becoming the battery problem normal priority was avoiding. The
 * kinds that bypass it, and the daily question (a broadcast, not a notification
 * row), sit outside that bound.
 */
export const DEFAULT_PUSH_PRIORITY: 'high' | 'normal' = 'high';

/**
 * Kinds that go out at normal priority instead. Empty on purpose. If battery
 * reports come in, the bulk kinds (`friend_post`, `daily_question`) are the first
 * to move here. A test pins this list, so adding to it is a deliberate edit.
 */
export const NORMAL_PRIORITY_KINDS: readonly string[] = [];

export function priorityForKind(kind: string | null | undefined): 'high' | 'normal' {
  if (typeof kind === 'string' && NORMAL_PRIORITY_KINDS.indexOf(kind) !== -1) return 'normal';
  return DEFAULT_PUSH_PRIORITY;
}

/**
 * Kinds that always deliver, however many notifications the day has already
 * produced.
 *
 * The daily cap exists so an engagement loop cannot turn into a spam machine.
 * It must never swallow a message a person is waiting on, or a decision about
 * their account — those are not engagement, they are the product working.
 *
 * Also what the cap's database query leaves out, so it is one list in one place.
 */
export const BYPASS_CAP_KINDS: readonly string[] = [
  'dm',
  'appeal_resolved',
  'content_removed',
  // report_urgent goes to moderators only, and has a 2-hour legal clock on it.
  'report_urgent',
  // rules_reminder is a legal notice (IT Rules 3(1)(c)); a busy day must not swallow it.
  'rules_reminder',
];

export function bypassesDailyCap(kind: string | null | undefined): boolean {
  return typeof kind === 'string' && BYPASS_CAP_KINDS.indexOf(kind) !== -1;
}

/**
 * How many non-essential pushes one person may receive in a day.
 *
 * Six is roughly one every waking three hours: enough for a couple of friends'
 * answers and a reaction or two, without the app becoming the thing you mute
 * first. The in-app inbox is never capped — only delivery is, so nothing is lost,
 * it just waits to be found.
 *
 * A day is a UTC day, which starts at 05:30 in India. What counts is a push the
 * cap let through, not a notification row: see capDecision. Rows that were held
 * back or muted do not use any of the six.
 */
export const DAILY_PUSH_CAP = 6;

/** The length of the day the cap counts in. Days start at the Unix epoch, so at 00:00 UTC. */
export const PUSH_DAY_MS = 24 * 60 * 60 * 1000;

/** The start of the day that `at` (milliseconds since the epoch) falls in. */
export function capDayStart(at: number, dayMs: number = PUSH_DAY_MS): number {
  return Math.floor(at / dayMs) * dayMs;
}

/**
 * The share of the day's pushes one kind may use, for the kinds that have one.
 *
 * `friend_post` is a notification for every follower of every post, so a person
 * who follows a lot of accounts can collect a dozen in an afternoon. With no share
 * of its own they used all of DAILY_PUSH_CAP before anyone liked, commented on or
 * followed that person, and everything later in the day was held back. With one,
 * DAILY_PUSH_CAP minus this many pushes are always left for everything else.
 * The cost: a quiet day with four friend posts and nothing else now delivers three.
 */
export const FRIEND_POST_PUSH_CAP = 3;

export function kindPushCap(kind: string | null | undefined): number | null {
  return kind === 'friend_post' ? FRIEND_POST_PUSH_CAP : null;
}

/**
 * Which preference switch governs a notification kind.
 *
 * Notification Preferences offers six switches. Kinds with no switch — the
 * daily question, moderation decisions, personal nudges — return null and are
 * never suppressed by this, because there is no control offering to stop them
 * and silently dropping them would be a lie by omission.
 */
export function prefKeyForKind(kind: string | null | undefined): string | null {
  switch (kind) {
    case 'like':        return 'likes';
    case 'comment':     return 'comments';
    case 'follow':      return 'follows';
    case 'dm':          return 'dms';
    case 'repost':      return 'reposts';
    case 'mention':
    case 'quote':       return 'mentions';
    default:            return null;
  }
}

/**
 * Whether a kind may be delivered, given the recipient's stored preferences.
 *
 * Absent means on. A user who has never opened the screen has an empty object,
 * and every kind must keep working for them.
 */
export function allowsKind(
  prefs: Record<string, unknown> | null | undefined,
  kind: string | null | undefined,
): boolean {
  const key = prefKeyForKind(kind);
  if (!key) return true;
  return prefs?.[key] !== false;
}

/** What the daily cap needs to know about one notification row. */
export interface CapRow {
  id: string;
  type: string;
  /** Milliseconds since the epoch: when the row was created. */
  at: number;
}

export interface CapDecision {
  push: boolean;
  /** Pushes the cap had let through earlier today. */
  sentToday: number;
  /** Rows replayed to find that out, this one excluded. */
  replayed: number;
  /** Which limit stopped it: the day's total, or the share of its own kind. */
  limitedBy: 'total' | 'kind' | null;
}

/** The kinds a recipient can switch off, which is every kind prefKeyForKind has a switch for. */
const SWITCHABLE_KINDS: readonly string[] = ['like', 'comment', 'follow', 'dm', 'repost', 'mention', 'quote'];

/** The kinds this recipient has switched off, for a database query to leave out. */
export function mutedKinds(prefs: Record<string, unknown> | null | undefined): string[] {
  const muted: string[] = [];
  for (let i = 0; i < SWITCHABLE_KINDS.length; i++) {
    if (!allowsKind(prefs, SWITCHABLE_KINDS[i])) muted.push(SWITCHABLE_KINDS[i]);
  }
  return muted;
}

function compareRows(a: CapRow, b: CapRow): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Whether `current` may be pushed, given the rows that came before it today.
 *
 * The cap used to count notification rows from the last 24 hours, whatever became
 * of them: a row held back, muted, or belonging to a person with no device still
 * counted, so a busy day shut the door for the rest of it and the door stayed shut
 * while the rows aged out. This walks the day so far instead. Rows are taken oldest
 * first and each one asks the same question the current one does; only a row the
 * cap let through is counted against the ones after it. So six is six pushes.
 *
 * Within a day, pushes only ever add up, so the answer needs only the first
 * DAILY_PUSH_CAP rows of the kinds with no share of their own and the first
 * FRIEND_POST_PUSH_CAP friend posts: two small queries, at most nine rows, however
 * busy the day (see deliver.ts). A rolling window cannot be had that way. What a
 * row may do there depends on what was let through up to a day before it, which
 * depends on the day before that, so a replay of any fixed length starts from a
 * guess and gives different jobs different answers. A day that starts empty does
 * not have that problem.
 *
 * The price is that the limit holds per UTC day (00:00 UTC is 05:30 in India), not
 * over any 24 hours: up to twice the cap can arrive either side of midnight. It is
 * also not a record of what was sent. A row the cap let through may still have found
 * no device, or met an Expo error, and counts all the same, which errs on the side of
 * holding back. A perfect record needs a column the worker stamps when Expo accepts a
 * push.
 *
 * Every row's answer depends only on the rows before it today, ordered by time and
 * then by id, so the jobs for a burst of rows agree with each other whichever order
 * they run in. Bypass kinds (BYPASS_CAP_KINDS) pass and are not counted. Kinds the
 * recipient has muted are not counted, using the preferences they have now.
 */
export function capDecision(input: {
  rows: readonly CapRow[];
  current: CapRow;
  prefs?: Record<string, unknown> | null;
  cap?: number;
  dayMs?: number;
}): CapDecision {
  const cap = input.cap === undefined ? DAILY_PUSH_CAP : input.cap;
  const dayMs = input.dayMs === undefined ? PUSH_DAY_MS : input.dayMs;
  const current = input.current;
  // A row with no time cannot be placed in a day, so it cannot be held to one.
  if (!current || typeof current.at !== 'number' || !isFinite(current.at)) {
    return { push: true, sentToday: 0, replayed: 0, limitedBy: null };
  }
  const dayStart = capDayStart(current.at, dayMs);

  // The past of `current` today, oldest first. It is never read from `rows`, so it
  // cannot count against itself; a row ordered after it (a job that ran late, or a tie
  // broken the other way) is not part of its past; a row from another day, or with no
  // usable time, is dropped.
  const earlier: CapRow[] = [];
  for (let i = 0; i < input.rows.length; i++) {
    const row = input.rows[i];
    if (!row || typeof row.id !== 'string' || typeof row.type !== 'string') continue;
    if (typeof row.at !== 'number' || !isFinite(row.at) || row.at < dayStart) continue;
    if (row.id === current.id || compareRows(row, current) >= 0) continue;
    earlier.push(row);
  }
  earlier.sort(compareRows);

  // The pushes the cap let through today, oldest first.
  const sent: CapRow[] = [];
  const judge = (row: CapRow): { push: boolean; limitedBy: 'total' | 'kind' | null } => {
    if (bypassesDailyCap(row.type)) return { push: true, limitedBy: null };
    if (!allowsKind(input.prefs, row.type)) return { push: false, limitedBy: null };
    if (sent.length >= cap) return { push: false, limitedBy: 'total' };
    const share = kindPushCap(row.type);
    if (share !== null) {
      let ofKind = 0;
      for (let i = 0; i < sent.length; i++) if (sent[i].type === row.type) ofKind++;
      if (ofKind >= share) return { push: false, limitedBy: 'kind' };
    }
    sent.push(row);
    return { push: true, limitedBy: null };
  };

  for (let i = 0; i < earlier.length; i++) judge(earlier[i]);
  const sentToday = sent.length;
  const verdict = judge(current);
  return { push: verdict.push, sentToday, replayed: earlier.length, limitedBy: verdict.limitedBy };
}
