// Local reminders for habits. Notification ids are per-device: kept in AsyncStorage, never in
// the synced habit doc, because another device schedules (and cancels) its own.
//
// A habit set for certain weekdays gets one weekly notification per weekday, so it no longer
// nags on rest days. Archiving a habit cancels its reminders; unarchiving puts them back.
// Never throws: reminders are best-effort.

import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { reminderWeekdays, type Habit } from './habits';

type Slot = 'reminder' | 'alarm';

const storeKey = (habitId: string, slot: Slot) =>
  slot === 'reminder' ? `mini:habits:notif:${habitId}` : `mini:habits:alarm:${habitId}`;

/** Ids saved by older builds are a single string; newer ones a JSON array. */
function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    // a bare id
  }
  return [raw];
}

async function cancelSlot(habitId: string, slot: Slot): Promise<void> {
  const ids = parseIds(await AsyncStorage.getItem(storeKey(habitId, slot)));
  for (const id of ids) await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  await AsyncStorage.removeItem(storeKey(habitId, slot));
}

async function scheduleSlot(habit: Habit, slot: Slot): Promise<void> {
  await cancelSlot(habit.id, slot);
  const time = slot === 'reminder' ? habit.reminder : habit.alarmTime;
  if (!time || habit.archived) return;
  const perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return;
  const body = slot === 'reminder' ? 'Time to keep the streak going.' : 'Custom alarm';
  const schedule = (spec: Notifications.NotificationTriggerInput) => Notifications.scheduleNotificationAsync({
    content: { title: habit.name, body, sound: true, data: { kind: 'habit_reminder' } },
    trigger: spec,
  });
  const weekdays = reminderWeekdays(habit);
  const ids: string[] = [];
  if (!weekdays) {
    ids.push(await schedule({ type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: time.hour, minute: time.minute }));
  } else {
    // expo weekdays run 1 (Sunday) to 7 (Saturday).
    for (const day of weekdays) {
      ids.push(await schedule({ type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: day + 1, hour: time.hour, minute: time.minute }));
    }
  }
  await AsyncStorage.setItem(storeKey(habit.id, slot), JSON.stringify(ids));
}

/** Schedule (or cancel) both the daily reminder and the custom alarm to match the habit. */
export async function syncHabitReminders(habit: Habit): Promise<void> {
  try {
    await scheduleSlot(habit, 'reminder');
    await scheduleSlot(habit, 'alarm');
  } catch {
    // Notifications unavailable (old build, denied): the habit still works.
  }
}

export async function cancelHabitReminders(habitId: string): Promise<void> {
  try {
    await cancelSlot(habitId, 'reminder');
    await cancelSlot(habitId, 'alarm');
  } catch {
    // ignore
  }
}
