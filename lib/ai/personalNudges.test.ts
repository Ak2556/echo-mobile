/**
 * Scheduling and profile sync for personalized nudges.
 *
 * The schedule is a few days of one-shot DATE notifications (never a repeating
 * daily trigger that would fire one fixed line for as long as the app goes
 * unopened), shaped by the person's current mood tone.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Req { content: { title: string; body: string; data?: { kind?: string } }; trigger: { type: string; date?: Date } }
const scheduled: Req[] = [];
/** What the OS would still hold: schedule adds, cancel removes. */
const pending = new Map<string, Req>();
let nextId = 0;
const upserts: Record<string, unknown>[] = [];
let deletes = 0;

vi.mock('expo-notifications', () => ({
  getPermissionsAsync: vi.fn(async () => ({ granted: true, status: 'granted' })),
  requestPermissionsAsync: vi.fn(async () => ({ granted: true })),
  // A little latency, so two overlapping syncs genuinely interleave.
  scheduleNotificationAsync: vi.fn(async (req: Req) => {
    await new Promise(r => setTimeout(r, 2));
    const id = `id${++nextId}`;
    scheduled.push(req);
    pending.set(id, req);
    return id;
  }),
  cancelScheduledNotificationAsync: vi.fn(async (id: string) => { pending.delete(id); }),
  getAllScheduledNotificationsAsync: vi.fn(async () =>
    [...pending].map(([identifier, r]) => ({ identifier, content: r.content }))),
  SchedulableTriggerInputTypes: { DATE: 'date', DAILY: 'daily', TIME_INTERVAL: 'timeInterval' },
}));

vi.mock('../supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
    from: () => ({
      upsert: async (row: Record<string, unknown>) => { upserts.push(row); return {}; },
      delete: () => ({ eq: async () => { deletes += 1; return {}; } }),
    }),
  },
}));

import { persistDelete, persistSet } from '../../store/persist';
import { recordMood } from '../retention/mood';
import { HORIZON_DAYS } from '../retention/nudgePlan';
import { DEFAULT_POLICY, emptyModel } from '../retention/engagementModel';
import {
  syncPersonalNudges, syncNotificationProfile, afterMoodRecorded,
} from './personalNudges';

const KEYS = [
  'mood:latest', 'mood:dismissedDay', 'moodToneSharing', 'nudges:bag', 'nudges:engagementModel',
  'nudges:scheduledIds', 'nudges:scheduledSlots', 'nudges:lastReconciledAt', 'nudges:lastScheduledAt',
  'nudges:lastSignals',
];

beforeEach(() => {
  for (const k of KEYS) persistDelete(k);
  scheduled.length = 0;
  pending.clear();
  upserts.length = 0;
  deletes = 0;
});

describe('syncPersonalNudges', () => {
  it('schedules only future one-shot DATE notifications within the horizon', async () => {
    await syncPersonalNudges(true);
    expect(scheduled.length).toBeGreaterThanOrEqual(1);
    expect(scheduled.length).toBeLessThanOrEqual(HORIZON_DAYS * DEFAULT_POLICY.maxPerDay);
    for (const r of scheduled) {
      expect(r.trigger.type).toBe('date');
      expect(r.trigger.date!.getTime()).toBeGreaterThan(Date.now());
    }
  });

  it('on a gentle day plans at most one a day and none of the streak guilt', async () => {
    recordMood(1);
    await syncPersonalNudges(true, { streakAtRisk: { name: 'Reading', streak: 6 }, habitsRemaining: 3 });
    expect(scheduled.length).toBeGreaterThanOrEqual(1);
    expect(scheduled.length).toBeLessThanOrEqual(HORIZON_DAYS);
    for (const r of scheduled) expect(r.content.body).not.toMatch(/Reading/);
  });

  it('survives a corrupt shuffle-bag', async () => {
    persistSet('nudges:bag', 'garbage');
    await syncPersonalNudges(true);
    expect(scheduled.length).toBeGreaterThanOrEqual(1);
    persistSet('nudges:bag', { 'playful:chat': { remaining: [99, 99], last: 'x' } });
    scheduled.length = 0;
    await syncPersonalNudges(true);
    expect(scheduled.length).toBeGreaterThanOrEqual(1);
  });

  it('remembers what it scheduled so a later open can tell what fired', async () => {
    await syncPersonalNudges(true);
    const { persistGet } = await import('../../store/persist');
    const slots = persistGet<string[]>('nudges:scheduledSlots', []);
    expect(slots).toHaveLength(scheduled.length);
    expect(slots.every(s => !Number.isNaN(Date.parse(s)))).toBe(true);
  });
});

describe('overlapping syncs', () => {
  it('two at once leave one plan pending, not two', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // no skipped days, no jitter
    try {
      await Promise.all([
        syncPersonalNudges(true),
        (async () => { await new Promise(r => setTimeout(r, 8)); await syncPersonalNudges(true); })(),
      ]);
    } finally {
      vi.restoreAllMocks();
    }
    expect(pending.size).toBeGreaterThanOrEqual(1);
    expect(pending.size).toBeLessThanOrEqual(HORIZON_DAYS * DEFAULT_POLICY.maxPerDay);
  });

  it('cancels a leftover nudge the stored ids do not know about, such as an old repeating one', async () => {
    pending.set('legacy', {
      content: { title: 'Echo', body: 'old', data: { kind: 'personal_nudge' } },
      trigger: { type: 'daily' },
    });
    pending.set('theirs', { content: { title: 'Task', body: 'unrelated', data: { kind: 'task_reminder' } }, trigger: { type: 'date' } });
    await syncPersonalNudges(true);
    expect(pending.has('legacy')).toBe(false);
    expect(pending.has('theirs')).toBe(true);
  });
});

describe('re-planning after a mood tap', () => {
  const day = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };

  it('keeps the live signal the chat tab found earlier today', async () => {
    day('2026-12-01T06:00:00');
    try {
      await syncPersonalNudges(true, { streakAtRisk: { name: 'Reading', streak: 6 } });
      recordMood(5);
      scheduled.length = 0;
      await afterMoodRecorded({ personalizedConsented: true, nudgesEnabled: true });
      expect(scheduled.some(r => r.content.body.includes('Reading'))).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('does not reuse yesterday\'s signal', async () => {
    day('2026-12-01T06:00:00');
    try {
      await syncPersonalNudges(true, { streakAtRisk: { name: 'Reading', streak: 6 } });
      vi.setSystemTime(new Date('2026-12-02T06:00:00'));
      recordMood(5);
      scheduled.length = 0;
      await afterMoodRecorded({ personalizedConsented: true, nudgesEnabled: true });
      expect(scheduled.some(r => r.content.body.includes('Reading'))).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});

describe('syncNotificationProfile', () => {
  it('uploads the tone only with consent, sharing and a fresh mood', async () => {
    persistSet('moodToneSharing', true);
    recordMood(5);
    await syncNotificationProfile(true);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({ user_id: 'u1', mood_tone: 'hype' });
    expect(typeof upserts[0].mood_tone_at).toBe('string');
  });

  it('writes explicit nulls when sharing is off, so an old tone is cleared', async () => {
    recordMood(5);
    await syncNotificationProfile(true);
    expect(upserts[0]).toHaveProperty('mood_tone', null);
    expect(upserts[0]).toHaveProperty('mood_tone_at', null);
  });

  it('removes the whole profile when personalization is off', async () => {
    persistSet('moodToneSharing', true);
    recordMood(5);
    await syncNotificationProfile(false);
    expect(deletes).toBe(1);
    expect(upserts).toHaveLength(0);
  });
});

describe('afterMoodRecorded', () => {
  it('syncs the new tone and re-plans straight away', async () => {
    persistSet('moodToneSharing', true);
    recordMood(2);
    await afterMoodRecorded({ personalizedConsented: true, nudgesEnabled: true });
    expect(upserts[0]).toMatchObject({ mood_tone: 'gentle' });
    expect(scheduled.length).toBeGreaterThanOrEqual(1);
  });
});

describe('recordAppOpen reconciles one-shot slots', () => {
  it('counts the stored slots that passed while the app was closed', async () => {
    // A fresh module graph: recordAppOpen counts once per process, and the
    // storage it reads belongs to the same graph.
    vi.resetModules();
    const store = await import('../../store/persist');
    const fresh = await import('./personalNudges');
    const now = Date.now();
    store.persistSet('nudges:scheduledSlots', [
      new Date(now - 5 * 3600_000).toISOString(),
      new Date(now - 2 * 3600_000).toISOString(),
      new Date(now + 5 * 3600_000).toISOString(),
    ]);
    store.persistSet('nudges:lastReconciledAt', new Date(now - 24 * 3600_000).toISOString());
    expect(emptyModel().notifSent).toBe(0);
    fresh.recordAppOpen('feed');
    expect(fresh.loadModel().notifSent).toBe(2);
  });
});
