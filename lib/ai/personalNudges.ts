/**
 * Personalized reach-back nudges — Stage 1 (on-device).
 *
 * Supersedes the fixed-slot proactiveNudges: instead of pinging everyone at
 * 09:00 / 19:30, it schedules local notifications at each user's *learned*
 * active hours (see engagementModel) and leads with the surface they actually
 * open, overridden by any live signal worth surfacing (an unanswered daily
 * question with a streak on the line beats a generic "come back").
 *
 * Guardrails (quiet hours, daily cap, dismiss back-off) live in the model so
 * personalization means *fewer, sharper* pings, not more.
 *
 * Stage 2 will move precise sent/opened accounting server-side; here we learn
 * timing + interest on-device and treat a notification tap as the open signal.
 *
 * The schedule is a few days of one-shot notifications, not a repeating daily
 * trigger: a repeating trigger fixes its line and its minute once, so it fires
 * the same words at the same time for as long as the app goes unopened. One-shots
 * can differ day to day, and they lapse by themselves after the horizon. The
 * person's current mood tone (see retention/mood) shapes the voice and the
 * frequency; see retention/nudgePlan for the randomness rules.
 */

import * as Notifications from 'expo-notifications';
import { persistGet, persistSet } from '../../store/persist';
import { supabase } from '../supabase';
import {
  type EngagementModel, type Surface, type NudgePolicy,
  emptyModel, recordOpen, recordNudgeOpened, plannedNudgeHours,
  topActiveHours, topSurface, DEFAULT_POLICY, reconcileSlots, localDayKey,
} from '../retention/engagementModel';
import { type NudgeSignals, type Draw, buildPlannedNudges } from './nudgeContent';
import { getRecentTools } from '../mini-apps/miniAppRecents';
import { planSlots } from '../retention/nudgePlan';
import { currentTone, getMood, isToneSharingOn, toneUpload } from '../retention/mood';
import { type BagState, drawFromBag } from '../notifications/moodCopy';

export type { NudgeSignals } from './nudgeContent';

const MODEL_KEY = 'nudges:engagementModel';
const IDS_KEY = 'nudges:scheduledIds';
/** ISO times of the nudges we last scheduled, so a later open can tell which fired. */
const SLOTS_KEY = 'nudges:scheduledSlots';
/** Shuffle-bag state, so a line is not repeated until its pool has been used. */
const BAG_KEY = 'nudges:bag';
/** The live signals of the last plan, with the day they were found, for a re-plan the chat tab did not make. */
const SIGNALS_KEY = 'nudges:lastSignals';
/** When the fatigue model was last brought up to date. */
const RECONCILED_KEY = 'nudges:lastReconciledAt';
/** When nudges were last scheduled, so a stale plan can be refreshed. */
const SCHEDULED_AT_KEY = 'nudges:lastScheduledAt';

export function loadModel(): EngagementModel {
  return persistGet<EngagementModel>(MODEL_KEY, emptyModel());
}
function saveModel(m: EngagementModel): void {
  persistSet(MODEL_KEY, m);
}

/**
 * Record an app open, and settle up for any nudges that fired while we were
 * closed.
 *
 * Order matters: reconcile first, then record the open. A nudge the user
 * actually tapped is handled by noteNudgeOpened, which resets the streak — so
 * doing it this way round means a tap still wins over the miss we just counted
 * for the same notification.
 */
let countedThisProcess = false;

export function recordAppOpen(surface?: Surface): void {
  try {
    const now = new Date();
    let model = loadModel();

    // One open per launch, however many screens announce themselves.
    //
    // The root layout records every open and the feed records its own, so
    // landing on the feed used to weight that hour twice while landing on a
    // thread from a notification weighted it once. topActiveHours reads those
    // weights, so the timing model was quietly biased toward whatever hour
    // people happened to open the feed. Later calls still attribute their
    // surface; only the hour is counted once.
    if (countedThisProcess) {
      if (surface) saveModel(recordOpen(model, now, surface, { hour: false }));
      return;
    }
    countedThisProcess = true;

    const stored = persistGet<string[]>(SLOTS_KEY, []);
    const slots = (Array.isArray(stored) ? stored : [])
      .map(iso => new Date(iso))
      .filter(d => !Number.isNaN(d.getTime()));
    const lastReconciled = persistGet<string>(RECONCILED_KEY, '');
    model = reconcileSlots(model, slots, lastReconciled ? new Date(lastReconciled) : null, now);
    persistSet(RECONCILED_KEY, now.toISOString());

    saveModel(recordOpen(model, now, surface));
  } catch { /* best effort */ }
}

/** A notification tap is our on-device "opened" signal — resets back-off. */
export function noteNudgeOpened(): void {
  try { saveModel(recordNudgeOpened(loadModel())); } catch { /* best effort */ }
}

/**
 * Stage 2b: upload the *derived* model (best UTC hours + top interest, plus a
 * coarse mood tone if the person agreed to share it) so the
 * server-side personalized-fanout can nudge at the right time. Strictly gated
 * on consent — when `consented` is false we delete any stored profile so the
 * server immediately stops targeting the user. Best-effort.
 */
export async function syncNotificationProfile(consented: boolean): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user?.id;
    if (!uid) return;

    if (!consented) {
      await supabase.from('notification_profiles').delete().eq('user_id', uid);
      return;
    }

    const model = loadModel();
    const now = new Date();
    // The model learns in LOCAL hours; convert each to its UTC hour (handles
    // half-hour offsets by materializing the local hour and reading UTC).
    const utcHours = [...new Set(topActiveHours(model, 4).map((h) => {
      const d = new Date(now);
      d.setHours(h, 0, 0, 0);
      return d.getUTCHours();
    }))];

    await supabase.from('notification_profiles').upsert({
      user_id: uid,
      best_hours: utcHours,
      top_surface: topSurface(model),
      // Explicit nulls when sharing is off or the mood has gone stale: that is
      // what clears a tone already stored server-side.
      ...toneUpload({ consented, sharing: isToneSharingOn(), reading: getMood(), now }),
      updated_at: now.toISOString(),
    });
  } catch { /* best effort */ }
}

async function cancelExisting(): Promise<void> {
  try {
    const prev = persistGet<string[]>(IDS_KEY, []);
    await Promise.all(prev.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
    persistSet(IDS_KEY, []);
  } catch { /* ignore */ }
  // The stored ids only know what a finished run recorded. Ask the OS too, so a
  // nudge left behind by an interrupted run, or an old repeating one from before
  // the one-shot schedule, cannot keep firing for good.
  try {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      all
        .filter((n) => (n.content?.data as { kind?: string } | undefined)?.kind === 'personal_nudge')
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
    );
  } catch { /* ignore */ }
}

function hasSignals(signals: NudgeSignals): boolean {
  return Boolean(
    signals.streakAtRisk || signals.dailyUnanswered || (signals.habitsRemaining ?? 0) > 0 ||
    (signals.unreadDMs ?? 0) > 0 || (signals.newFollowers ?? 0) > 0 ||
    signals.focusGoal || (signals.bestStreak && signals.bestStreak.streak >= 5),
  );
}

/** Today's signals from the last plan that had any, or none if they are from another day. */
function todaysSignals(now: Date): NudgeSignals {
  const saved = persistGet<{ day?: string; signals?: NudgeSignals } | null>(SIGNALS_KEY, null);
  return saved && saved.day === localDayKey(now) && saved.signals ? saved.signals : {};
}

/**
 * (Re)schedule the day's personalized nudges. Idempotent — cancels the previous
 * set first, so it's safe to call on every app open. Quietly no-ops if
 * notifications are not granted or nudges are disabled.
 *
 * It CHECKS the permission and never REQUESTS it. This runs from the root
 * layout on every launch, signed in or not, and requesting here put the OS
 * prompt in front of a brand-new install before it had shown anything —
 * bypassing the in-context pre-prompt (components/onboarding/PushPrePrompt)
 * whose whole job is to ask at the right moment (2026-09-30 release audit).
 * Once the user grants it there, the next launch schedules the plan.
 */
/**
 * Plans run one at a time. Cancelling reads the ids a finished run stored, so
 * two overlapping runs (a mood tap during the chat tab's sync, say) each saw an
 * empty list, cancelled nothing, and left both plans pending: double the nudges
 * for up to three days.
 */
let syncChain: Promise<void> = Promise.resolve();

export function syncPersonalNudges(
  enabled: boolean,
  signals: NudgeSignals = {},
  policy: NudgePolicy = DEFAULT_POLICY,
): Promise<void> {
  const run = syncChain.then(() => runSync(enabled, signals, policy));
  syncChain = run.catch(() => {});
  return run;
}

async function runSync(
  enabled: boolean,
  signals: NudgeSignals,
  policy: NudgePolicy,
): Promise<void> {
  await cancelExisting();
  if (!enabled) return;
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;

    const model = loadModel();
    const hours = plannedNudgeHours(model, policy);
    if (hours.length === 0) return;

    const now = new Date();
    const tone = currentTone(now);
    const hasLiveSignal = Boolean(
      signals.streakAtRisk || signals.dailyUnanswered || (signals.habitsRemaining ?? 0) > 0 ||
      (signals.focusGoal && signals.focusGoal.done > 0 && signals.focusGoal.done < signals.focusGoal.goal),
    );
    if (hasSignals(signals)) persistSet(SIGNALS_KEY, { day: localDayKey(now), signals });
    const slots = planSlots({ hours, tone, policy, now, rand: Math.random, hasLiveSignal });

    // Mini-apps the user actually opens drive the throughout-the-day nudges.
    const favoriteMiniApps = await getRecentTools().catch(() => [] as string[]);

    // A shuffle-bag per pool, persisted, so the same line is not drawn again
    // until the rest have been used.
    let bag = persistGet<BagState>(BAG_KEY, {});
    const draw: Draw = (key, pool) => {
      const r = drawFromBag(bag, key, pool.length, Math.random);
      bag = r.bag;
      return pool[r.index];
    };

    const ids: string[] = [];
    const slotTimes: string[] = [];
    try {
      for (let day = 0; day < 8; day++) {
        const daySlots = slots.filter(s => s.dayOffset === day);
        if (daySlots.length === 0) continue;
        // Live signals describe today only; later days lean on interests, with
        // the favourite apps rotated so the same one does not lead every day.
        const rotated = favoriteMiniApps.length
          ? [...favoriteMiniApps.slice(day % favoriteMiniApps.length), ...favoriteMiniApps.slice(0, day % favoriteMiniApps.length)]
          : [];
        const daySignals: NudgeSignals = day === 0
          ? { ...signals, favoriteMiniApps: rotated }
          : { favoriteMiniApps: rotated };
        const planned = buildPlannedNudges(
          model, daySignals, daySlots.map(s => s.at.getHours()), { tone, draw },
        );
        for (let i = 0; i < planned.length; i++) {
          const n = planned[i];
          const at = daySlots[i].at;
          const id = await Notifications.scheduleNotificationAsync({
            content: {
              title: n.title,
              body: n.body,
              sound: true,
              data: { kind: 'personal_nudge', surface: n.surface, route: n.route ?? null },
            },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
          });
          ids.push(id);
          slotTimes.push(at.toISOString());
        }
      }
    } finally {
      // Record whatever was scheduled even if one call threw part-way, so the
      // next sync can cancel it instead of leaving orphans that double-fire.
      persistSet(IDS_KEY, ids);
      persistSet(SLOTS_KEY, slotTimes);
      persistSet(BAG_KEY, bag);
    }
    persistSet(SCHEDULED_AT_KEY, new Date().toISOString());
    // Start the reconcile clock now; anything scheduled before this moment has
    // already been accounted for.
    persistSet(RECONCILED_KEY, new Date().toISOString());
  } catch { /* notifications unavailable (old build / denied) */ }
}

/**
 * A mood was just tapped: send the new tone to the server (if shared) and
 * re-plan the coming days now, since the tone changes both words and
 * frequency. Today's live signals are reused from the last plan that had any.
 */
export async function afterMoodRecorded(opts: {
  personalizedConsented: boolean;
  nudgesEnabled: boolean;
}): Promise<void> {
  await syncNotificationProfile(opts.personalizedConsented);
  // Today's signals from the last plan, so the daily check-in does not quietly
  // swap a streak-at-risk nudge for a generic one.
  await syncPersonalNudges(opts.nudgesEnabled, todaysSignals(new Date()));
}

/**
 * How long a nudge plan is allowed to stand before it is rebuilt.
 *
 * Under a day, so the plan tracks a person whose routine shifts, and so the
 * fatigue model's back-off reaches the schedule rather than only the decision
 * to send.
 */
const PLAN_MAX_AGE_MS = 20 * 60 * 60 * 1000;

/**
 * Make sure a nudge plan exists, without needing a particular screen.
 *
 * Scheduling used to happen in one place: a focus effect on the chat tab. A
 * user who never opened that tab was never scheduled anything at all, which is
 * to say the retention loop was off for exactly the people it exists for.
 *
 * This runs on app open with whatever signals are to hand. The chat tab still
 * reschedules with its richer context — streak at risk, habits outstanding —
 * and because that path writes the same keys, the sharper plan simply replaces
 * this one.
 */
export async function ensureNudgesScheduled(enabled: boolean): Promise<void> {
  if (!enabled) return;
  try {
    const last = persistGet<string>(SCHEDULED_AT_KEY, '');
    if (last && Date.now() - new Date(last).getTime() < PLAN_MAX_AGE_MS) return;
    await syncPersonalNudges(true);
  } catch { /* best effort */ }
}
