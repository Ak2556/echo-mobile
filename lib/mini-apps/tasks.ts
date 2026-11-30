import AsyncStorage from '@react-native-async-storage/async-storage';
import { pullMiniAppIfNewer, pushMiniApp } from './miniAppSync';
import { pushTasksStructured } from './tasksRemote';
import { localDayKey, shiftDayKey } from '../core/localDate';

export const TASKS_KEY = 'mini:tasks';

export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';

export type TaskRepeat = 'daily' | 'weekdays' | 'weekly' | 'monthly';
export const TASK_REPEATS: TaskRepeat[] = ['daily', 'weekdays', 'weekly', 'monthly'];

/** Minutes before the due time that the reminder fires. 0 = at the due time. */
export const REMIND_BEFORE_OPTIONS = [0, 10, 30, 60, 1440] as const;

export interface SubTask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  /** Time of day for the due date, "HH:MM" (24h). Absent = no specific time. */
  time?: string;
  /** Scheduled local-notification id for the reminder, so it can be cancelled. */
  reminderId?: string;
  /** Specific time to trigger an alarm/notification */
  alarmTime?: { hour: number; minute: number } | null;
  done: boolean;
  priority: TaskPriority;
  /** Completing a repeating task creates the next one. */
  repeat?: TaskRepeat;
  /** Minutes before the due time to remind. Absent or 0 = at the due time. */
  remindBefore?: number;
  subtasks?: SubTask[];
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export function taskDueAt(task: Pick<TaskItem, 'due' | 'time' | 'alarmTime'>): Date | null {
  if (!task.due) return null;
  if (task.alarmTime) {
    const hh = String(task.alarmTime.hour).padStart(2, '0');
    const mm = String(task.alarmTime.minute).padStart(2, '0');
    const d = new Date(`${task.due}T${hh}:${mm}:00`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const iso = task.time ? `${task.due}T${task.time}:00` : `${task.due}T09:00:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** When the reminder should fire: the due time minus the lead time. */
export function taskReminderAt(task: Pick<TaskItem, 'due' | 'time' | 'alarmTime' | 'remindBefore'>): Date | null {
  const due = taskDueAt(task);
  if (!due) return null;
  return new Date(due.getTime() - Math.max(0, task.remindBefore ?? 0) * 60_000);
}

export function todayTaskDate(): string {
  return localDayKey();
}

export function tomorrowTaskDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return localDayKey(d);
}

function normalize(raw: unknown): TaskItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Partial<TaskItem> => !!item && typeof item === 'object')
    .map(item => {
      const priority: TaskPriority = ['low', 'high', 'urgent'].includes(item.priority as string) ? item.priority as TaskPriority : 'normal';
      
      let subtasks: SubTask[] | undefined;
      if (Array.isArray(item.subtasks)) {
        subtasks = item.subtasks.map(st => ({
          id: typeof st?.id === 'string' ? st.id : `${Date.now()}-${Math.random()}`,
          title: typeof st?.title === 'string' ? st.title : '',
          done: st?.done === true
        })).filter(st => st.title.trim());
      }

      let tags: string[] | undefined;
      if (Array.isArray(item.tags)) {
        tags = item.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
      }

      return {
        id: typeof item.id === 'string' ? item.id : `${Date.now()}`,
        title: typeof item.title === 'string' ? item.title : '',
        notes: typeof item.notes === 'string' ? item.notes : undefined,
        due: typeof item.due === 'string' ? item.due : undefined,
        repeat: TASK_REPEATS.includes(item.repeat as TaskRepeat) ? item.repeat as TaskRepeat : undefined,
        remindBefore: typeof item.remindBefore === 'number' && item.remindBefore > 0 ? item.remindBefore : undefined,
        // Without this the bell vanished after a restart and a done task's reminder could not be cancelled.
        reminderId: typeof item.reminderId === 'string' ? item.reminderId : undefined,
        time: typeof item.time === 'string' ? item.time : undefined,
        alarmTime: item.alarmTime && typeof item.alarmTime === 'object' && 'hour' in item.alarmTime ? item.alarmTime as { hour: number; minute: number } : undefined,
        done: item.done === true,
        priority,
        subtasks,
        tags,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
      };
    })
    .filter(item => item.title.trim());
}

export async function loadTasks(): Promise<TaskItem[]> {
  const remote = await pullMiniAppIfNewer('tasks');
  if (Array.isArray(remote)) {
    const next = normalize(remote);
    await AsyncStorage.setItem(TASKS_KEY, JSON.stringify(next));
    if (next.length) pushTasksStructured(next); // backfill for existing users
    return next;
  }
  try {
    const local = normalize(JSON.parse((await AsyncStorage.getItem(TASKS_KEY)) ?? '[]'));
    if (local.length) pushTasksStructured(local); // backfill for existing users
    return local;
  } catch {
    return [];
  }
}

export async function saveTasks(tasks: TaskItem[]): Promise<void> {
  const sorted = tasks.slice().sort((a, b) =>
    Number(a.done) - Number(b.done) ||
    priorityWeight(b.priority) - priorityWeight(a.priority) ||
    String(a.due ?? '9999').localeCompare(String(b.due ?? '9999')) ||
    new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  await AsyncStorage.setItem(TASKS_KEY, JSON.stringify(sorted));
  pushMiniApp('tasks', sorted);
  pushTasksStructured(sorted);
}

export function priorityWeight(priority: TaskPriority): number {
  return priority === 'urgent' ? 4 : priority === 'high' ? 3 : priority === 'normal' ? 2 : 1;
}

export function taskStats(tasks: TaskItem[]) {
  const today = todayTaskDate();
  const open = tasks.filter(task => !task.done);
  return {
    total: tasks.length,
    open: open.length,
    done: tasks.length - open.length,
    // Today's list includes what is overdue, so its count does too.
    dueToday: open.filter(task => task.due && task.due <= today).length,
    overdue: open.filter(task => task.due && task.due < today).length,
    high: open.filter(task => task.priority === 'high').length,
  };
}

export function isOverdue(task: Pick<TaskItem, 'due' | 'done'>, today: string = todayTaskDate()): boolean {
  return !task.done && !!task.due && task.due < today;
}

/** The day after `due` on which a repeating task comes round again. */
export function nextDue(due: string, repeat: TaskRepeat): string {
  if (repeat === 'daily') return shiftDayKey(due, 1);
  if (repeat === 'weekly') return shiftDayKey(due, 7);
  if (repeat === 'weekdays') {
    let next = shiftDayKey(due, 1);
    for (let i = 0; i < 2; i++) {
      const dow = new Date(`${next}T12:00:00`).getDay();
      if (dow !== 0 && dow !== 6) break;
      next = shiftDayKey(next, 1);
    }
    return next;
  }
  // monthly: same day next month, clamped (31 Jan -> 28 Feb).
  const [y, m, d] = due.split('-').map(Number);
  const target = new Date(y, m, 1, 12);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, lastDay));
  return localDayKey(target);
}

/**
 * The task that replaces a completed repeating one. It skips past days already gone, so a
 * daily task left a week undone comes back today, not as a week of overdue copies.
 */
export function nextOccurrence(task: TaskItem, newId: string, now: Date = new Date()): TaskItem | null {
  if (!task.repeat) return null;
  const today = localDayKey(now);
  let due = nextDue(task.due ?? today, task.repeat);
  for (let i = 0; i < 400 && due < today; i++) due = nextDue(due, task.repeat);
  const stamp = now.toISOString();
  return {
    ...task,
    id: newId,
    due,
    done: false,
    reminderId: undefined,
    subtasks: task.subtasks?.map(st => ({ ...st, done: false })),
    createdAt: stamp,
    updatedAt: stamp,
  };
}

export type TaskSort = 'date' | 'priority';

/** Order for the open list: dated before undated and sooner first (overdue lands on top), ties by the other key. */
export function sortOpenTasks(tasks: TaskItem[], mode: TaskSort): TaskItem[] {
  const byDate = (a: TaskItem, b: TaskItem) => {
    if (!a.due && !b.due) return 0;
    if (!a.due) return 1;
    if (!b.due) return -1;
    return a.due.localeCompare(b.due)
      || (taskDueAt(a)?.getTime() ?? 0) - (taskDueAt(b)?.getTime() ?? 0);
  };
  const byPriority = (a: TaskItem, b: TaskItem) => priorityWeight(b.priority) - priorityWeight(a.priority);
  const cmp = mode === 'priority'
    ? (a: TaskItem, b: TaskItem) => byPriority(a, b) || byDate(a, b)
    : (a: TaskItem, b: TaskItem) => byDate(a, b) || byPriority(a, b);
  return tasks.slice().sort((a, b) => cmp(a, b) || new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}
