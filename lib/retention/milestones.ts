// Milestone celebrations — a local notification the moment a habit crosses a
// streak milestone or Fitness hits its weekly workout goal. Fires only if
// notifications are already granted (never prompts mid-celebration) and each
// milestone fires once (a persisted "celebrated" set de-dupes).

import AsyncStorage from '@react-native-async-storage/async-storage';
import { localDayKey, localDayKeyOfIso } from '../core/localDate';
import * as Notifications from 'expo-notifications';
import { STREAK_MILESTONES, getHabitStreak, isWeeklyGoalHabit, type Habit } from '../mini-apps/habits';
import type { FitnessDoc } from '../mini-apps/fitness';

const CELEB_KEY = 'mini:milestonesCelebrated';

// Celebrations should feel like a friend hyping you up, not a receipt.
const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

async function loadCelebrated(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(CELEB_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

async function saveCelebrated(set: Set<string>): Promise<void> {
  try {
    await AsyncStorage.setItem(CELEB_KEY, JSON.stringify([...set].slice(-500)));
  } catch {
    // ignore
  }
}

async function alreadyGranted(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

async function fire(title: string, body: string): Promise<void> {
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: true, data: { kind: 'milestone' } },
      trigger: null, // present immediately
    });
  } catch {
    // ignore
  }
}

/** Monday-based ISO-ish week key, e.g. 2026-W30. */
function weekKey(d = new Date()): string {
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const jan1 = new Date(monday.getFullYear(), 0, 1);
  const week = Math.ceil(((monday.getTime() - jan1.getTime()) / 86_400_000 + jan1.getDay() + 1) / 7);
  return `${monday.getFullYear()}-W${week}`;
}

export function celebrateHabitMilestones(habits: Habit[]): void {
  void (async () => {
    try {
      if (!(await alreadyGranted())) return;
      const celebrated = await loadCelebrated();
      let changed = false;
      for (const h of habits) {
        // Weekly-goal habits count weeks; the copy below says days.
        if (h.archived || isWeeklyGoalHabit(h)) continue;
        const streak = getHabitStreak(h);
        const milestone = [...STREAK_MILESTONES].reverse().find(m => streak >= m);
        if (!milestone) continue;
        const key = `habit:${h.id}:${milestone}`;
        if (celebrated.has(key)) continue;
        // Mark this and every lower milestone for this habit as done.
        for (const m of STREAK_MILESTONES) if (m <= milestone) celebrated.add(`habit:${h.id}:${m}`);
        changed = true;
        await fire('🔥 Streak milestone!', pick([
          `${milestone} days on ${h.name}. Absolutely unhinged consistency. Keep going.`,
          `${milestone}-day ${h.name} streak. Who ARE you? (Someone amazing, clearly.)`,
          `${milestone} days straight on ${h.name}. The discipline is frankly showing off.`,
          `${milestone} days of ${h.name}. Scientists are baffled. Keep it up.`,
          `${milestone}-day ${h.name} streak — you’re basically a machine now. A cool one.`,
          `${milestone} days on ${h.name} without missing. Legend behavior, no notes.`,
        ]));
      }
      if (changed) await saveCelebrated(celebrated);
    } catch {
      // ignore
    }
  })();
}

export function celebrateFitnessMilestones(doc: FitnessDoc): void {
  void (async () => {
    try {
      if (!(await alreadyGranted())) return;
      const goal = doc.goals.workoutsPerWeek;
      if (!goal || goal <= 0) return;
      const wk = weekKey();
      const start = (() => {
        const m = new Date();
        m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
        return localDayKey(m);
      })();
      const count = doc.workouts.filter(w => localDayKeyOfIso(w.date || '') >= start).length;
      if (count < goal) return;
      const key = `fitness:weekgoal:${wk}`;
      const celebrated = await loadCelebrated();
      if (celebrated.has(key)) return;
      celebrated.add(key);
      await saveCelebrated(celebrated);
      await fire('💪 Weekly goal hit!', pick([
        `${count}/${goal} workouts this week. Certified beast behavior.`,
        `${count}/${goal} this week — goal smashed. Go be insufferably proud.`,
        `${count}/${goal} workouts done. Your future self is doing a little dance.`,
        `${count}/${goal} this week. The gym should be paying YOU.`,
        `${count}/${goal} workouts. Weekly goal? Obliterated. Take a bow.`,
      ]));
    } catch {
      // ignore
    }
  })();
}
