import React, { useMemo, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, TextInput, Pressable, Keyboard, Modal, ScrollView, Platform } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ArrowsClockwise, Bell, CheckCircle, CircleDashed, Flag, Plus, Trash, Tag, NotePencil, X, WarningCircle } from 'phosphor-react-native';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { EdgeFeaturePanel } from '../../components/mini-apps/EdgeFeaturePanel';
import { MiniChip, MiniCommandDeck, MiniEmptyState } from '../../components/mini-apps/MiniKit';
import { useTheme } from '../../lib/ui/theme';
import { useI18n, ttx } from '../../lib/i18n/i18n';
import { showToast } from '../../components/ui/Toast';
import {
  TaskItem, TaskPriority, TaskRepeat, TaskSort, SubTask, loadTasks, saveTasks, taskStats,
  todayTaskDate, tomorrowTaskDate, TASK_REPEATS, REMIND_BEFORE_OPTIONS, nextOccurrence, sortOpenTasks,
} from '../../lib/mini-apps/tasks';
import { parseTaskInput } from '../../lib/mini-apps/taskInput';
import { scheduleTaskReminder, cancelTaskReminder } from '../../lib/mini-apps/taskReminders';
import { parseVoiceTask, type AlarmTime, type VoiceTask } from '../../lib/mini-apps/voiceTask';
import { ActionSheet } from '../../components/common/ActionSheet';
import { BottomSheet } from '../../components/common/BottomSheet';
import { tap } from '../../lib/ui/haptics';
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown, Layout } from 'react-native-reanimated';
import { DateTimePicker } from '../../components/ui/DateTimePicker';

type Filter = 'any' | 'today' | 'upcoming' | 'someday' | 'done';

function formatTaskTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const ampm = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function formatAlarmTime(alarm: { hour: number; minute: number }): string {
  const ampm = alarm.hour < 12 ? 'AM' : 'PM';
  const h12 = alarm.hour % 12 === 0 ? 12 : alarm.hour % 12;
  return `${h12}:${String(alarm.minute).padStart(2, '0')} ${ampm}`;
}

// Lowest to highest, so the row reads as a scale.
const PRIORITIES: { id: TaskPriority; label: string; tone: 'textSecondary' | 'warning' | 'danger' | 'success' }[] = [
  { id: 'low', label: 'Low', tone: 'success' },
  { id: 'normal', label: 'Normal', tone: 'textSecondary' },
  { id: 'high', label: 'High', tone: 'warning' },
  { id: 'urgent', label: 'Urgent', tone: 'danger' },
];

const REPEAT_LABEL: Record<TaskRepeat, string> = { daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', monthly: 'Monthly' };

function remindLabel(minutes: number): string {
  if (minutes === 0) return 'At time';
  if (minutes === 1440) return '1 day before';
  if (minutes === 60) return '1 hour before';
  return `${minutes} min before`;
}

function OptionChips<T extends string | number | undefined>({ options, value, onSelect }: {
  options: { value: T; label: string }[];
  value: T;
  onSelect: (value: T) => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map(option => {
        const on = option.value === value;
        return (
          <Pressable key={String(option.value)} onPress={() => { tap('selection'); onSelect(option.value); }} accessibilityRole="button" accessibilityState={{ selected: on }}>
            <View style={{ borderRadius: radius.full, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: on ? colors.accent : colors.surfaceHover, borderWidth: on ? 0 : 1, borderColor: colors.border }}>
              <Text style={{ color: on ? colors.bg : colors.textSecondary, fontSize: fontSizes.small, fontWeight: '800' }}>{option.label}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TasksScreen() {
  const { colors, radius, fontSizes, animation } = useTheme();
  const { tt } = useI18n();
  const accent = colors.accent; 
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('normal');
  const [due, setDue] = useState<string | undefined>(todayTaskDate());
  const [alarmTime, setAlarmTime] = useState<{ hour: number, minute: number } | null>(null);
  const [repeat, setRepeat] = useState<TaskRepeat | undefined>(undefined);
  const [remindBefore, setRemindBefore] = useState(0);
  const [sort, setSort] = useState<TaskSort>('date');
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [filter, setFilter] = useState<Filter>('today');
  const { vAction, vValue } = useLocalSearchParams<{ vAction?: string; vValue?: string }>();
  const didVoiceRef = React.useRef(false);
  // A spoken reminder waits here for a yes: it is shown, then set, never set silently.
  const [pendingVoice, setPendingVoice] = useState<VoiceTask | null>(null);
  
  // Detail Modal State
  const [detailTask, setDetailTask] = useState<TaskItem | null>(null);
  const [detailNotes, setDetailNotes] = useState('');
  const [detailTags, setDetailTags] = useState('');
  const [detailSubtask, setDetailSubtask] = useState('');
  const [detailAlarm, setDetailAlarm] = useState<{ hour: number, minute: number } | null>(null);
  const [showAlarmPicker, setShowAlarmPicker] = useState(false);
  const [showAddSheet, setShowAddSheet] = useState(false);

  useFocusEffect(React.useCallback(() => {
    loadTasks().then((loaded) => {
      const a = typeof vAction === 'string' ? vAction.toLowerCase() : '';
      const text = typeof vValue === 'string' ? vValue.trim() : '';
      if (!didVoiceRef.current && a === 'add' && text) {
        didVoiceRef.current = true;
        const parsed = parseVoiceTask(text);
        if (parsed.alarmTime) {
          // "...at seven tomorrow" is a reminder: show it first.
          setTasks(loaded);
          setPendingVoice(parsed);
        } else {
          const now = new Date().toISOString();
          const base: TaskItem = { id: `${Date.now()}`, title: parsed.title, done: false, priority: 'normal', due: parsed.due, createdAt: now, updatedAt: now };
          const next = [base, ...loaded];
          setTasks(next);
          void saveTasks(next);
        }
      } else {
        setTasks(loaded);
      }
    }).catch(() => setTasks([]));
  }, [vAction, vValue]));

  const stats = taskStats(tasks);
  const todayDate = todayTaskDate();
  
  const visible = useMemo(() => {
    // Done tasks have their own tab, newest first.
    if (filter === 'done') {
      return tasks.filter(task => task.done).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }
    let filtered = tasks.filter(task => !task.done);
    // Today is what is due today and what was due before and is still open.
    if (filter === 'today') filtered = filtered.filter(task => task.due && task.due <= todayDate);
    else if (filter === 'upcoming') filtered = filtered.filter(task => task.due && task.due > todayDate);
    else if (filter === 'someday') filtered = filtered.filter(task => !task.due);
    return sortOpenTasks(filtered, sort);
  }, [filter, tasks, todayDate, sort]);

  const typed = useMemo(() => (title.trim() ? parseTaskInput(title) : null), [title]);

  const update = (next: TaskItem[]) => {
    setTasks(next);
    void saveTasks(next);
  };

  const shortDate = (due: string) => new Date(`${due}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const dayLabel = (due: string) =>
    due === todayTaskDate() ? tt('Today') : due === tomorrowTaskDate() ? tt('Tomorrow') : shortDate(due);

  const commitVoiceReminder = async (spoken: VoiceTask, alarm: AlarmTime) => {
    setPendingVoice(null);
    const now = new Date().toISOString();
    const base: TaskItem = {
      id: `${Date.now()}`, title: spoken.title, done: false, priority: 'normal',
      due: spoken.due, alarmTime: alarm, createdAt: now, updatedAt: now,
    };
    const reminderId = (await scheduleTaskReminder(base)) ?? undefined;
    update([{ ...base, reminderId }, ...tasks]);
    showToast(`${tt('Reminder set for')} ${dayLabel(spoken.due)}, ${formatAlarmTime(alarm)}`, '');
  };

  const add = async () => {
    const raw = title.trim();
    if (!raw) return;
    // "Call mom tomorrow at 5pm" carries its own day, time and repeat. A schedule picked
    // by hand wins over what was typed.
    const parsed = parseTaskInput(raw);
    const clean = parsed.matched ? parsed.title : raw;
    const pickedByHand = !!alarmTime;
    const effectiveDue = parsed.matched && !pickedByHand && (parsed.hadDay || parsed.alarmTime || parsed.repeat) ? parsed.due : due;
    const effectiveAlarm = pickedByHand ? alarmTime : parsed.matched ? parsed.alarmTime : null;
    const effectiveRepeat = repeat ?? parsed.repeat;
    const now = new Date().toISOString();
    const base: TaskItem = {
      id: `${Date.now()}`,
      title: clean,
      notes: notes.trim() || undefined,
      due: effectiveDue,
      alarmTime: effectiveAlarm || undefined,
      repeat: effectiveRepeat,
      remindBefore: effectiveAlarm && remindBefore > 0 ? remindBefore : undefined,
      done: false,
      priority,
      createdAt: now,
      updatedAt: now,
      subtasks: [],
      tags: [],
    };
    const reminderId = effectiveAlarm ? (await scheduleTaskReminder(base)) ?? undefined : undefined;
    update([{ ...base, reminderId }, ...tasks]);
    setTitle('');
    setNotes('');
    setDue(todayTaskDate());
    setAlarmTime(null);
    setRepeat(undefined);
    setRemindBefore(0);
    setShowAddPicker(false);
    setShowAddSheet(false);
    tap('success');
    Keyboard.dismiss();
    showToast(reminderId ? tt('Task added · reminder set') : tt('Task added'), tt('Tasks'));
  };

  // Apply against the latest list, so an Undo pressed after other edits
  // doesn't roll those back.
  const updateLatest = (change: (prev: TaskItem[]) => TaskItem[]) => {
    setTasks(prev => {
      const next = change(prev);
      void saveTasks(next);
      return next;
    });
  };

  // A task put back (Undo, or ticked off the Done tab) gets its reminder back too: completing
  // it cancelled the notification.
  const reopened = async (task: TaskItem): Promise<TaskItem> => {
    const restored: TaskItem = { ...task, done: false, updatedAt: new Date().toISOString() };
    const reminderId = restored.alarmTime || restored.time ? (await scheduleTaskReminder(restored)) ?? undefined : undefined;
    return { ...restored, reminderId };
  };

  const toggle = (task: TaskItem) => {
    tap('light');
    if (task.done) {
      void reopened(task).then(back => updateLatest(prev => prev.map(item => item.id === task.id ? back : item)));
      return;
    }
    void cancelTaskReminder(task.reminderId);
    // Finishing a repeating task creates the next one.
    const nextId = `${Date.now()}-next`;
    const next = nextOccurrence(task, nextId);
    const spawned: { reminderId?: string } = {};
    const stamp = new Date().toISOString();
    update([
      ...(next ? [next] : []),
      ...tasks.map(item => item.id === task.id ? { ...item, done: true, reminderId: undefined, updatedAt: stamp } : item),
    ]);
    if (next && next.alarmTime) {
      void scheduleTaskReminder(next).then(id => {
        if (!id) return;
        spawned.reminderId = id;
        updateLatest(prev => prev.map(item => item.id === nextId ? { ...item, reminderId: id } : item));
      });
    }
    showToast(next ? `${tt('Task done')} · ${tt('next')} ${dayLabel(next.due ?? todayTaskDate())}` : tt('Task done'), '✓', {
      label: tt('Undo'),
      onPress: () => {
        void cancelTaskReminder(spawned.reminderId);
        void reopened(task).then(back => updateLatest(prev =>
          prev.filter(item => item.id !== nextId).map(item => item.id === task.id ? back : item)));
      },
    });
  };

  const clearDone = () => {
    const gone = tasks.filter(task => task.done);
    if (!gone.length) return;
    update(tasks.filter(task => !task.done));
    showToast(tt('Cleared completed tasks'), '', {
      label: tt('Undo'),
      onPress: () => updateLatest(prev => [...prev, ...gone.filter(g => !prev.some(p => p.id === g.id))]),
    });
  };

  const remove = (task: TaskItem) => {
    void cancelTaskReminder(task.reminderId);
    const index = tasks.findIndex(item => item.id === task.id);
    update(tasks.filter(item => item.id !== task.id));
    showToast(tt('Task deleted'), '', {
      label: tt('Undo'),
      onPress: () => updateLatest(prev => prev.some(item => item.id === task.id)
        ? prev
        : [...prev.slice(0, index), { ...task, reminderId: undefined }, ...prev.slice(index)]),
    });
  };

  const openDetail = (task: TaskItem) => {
    setDetailTask(task);
    setDetailNotes(task.notes || '');
    setDetailTags((task.tags || []).join(', '));
    setDetailAlarm(task.alarmTime || null);
    setShowAlarmPicker(false);
  };

  const closeDetail = async () => {
    if (detailTask) {
      const partial: Partial<TaskItem> = {
        notes: detailNotes.trim() || undefined,
        tags: detailTags.split(',').map(t => t.trim()).filter(t => t.length > 0),
        alarmTime: detailAlarm
      };
      
      const updated = { ...detailTask, ...partial };
      
      if (detailAlarm && !detailTask.done) {
         // Rescheduling cancels the old one first, so this is safe to do on every close.
         updated.reminderId = await scheduleTaskReminder(updated as TaskItem) ?? undefined;
         partial.reminderId = updated.reminderId;
      } else if (!detailAlarm && detailTask.alarmTime) {
         void cancelTaskReminder(detailTask.reminderId);
         partial.reminderId = undefined;
      }
      
      updateTask(detailTask.id, partial);
    }
    setDetailTask(null);
  };

  const updateTask = (id: string, partial: Partial<TaskItem>) => {
    update(tasks.map(item => item.id === id ? { ...item, ...partial, updatedAt: new Date().toISOString() } : item));
    if (detailTask && detailTask.id === id) {
      setDetailTask({ ...detailTask, ...partial, updatedAt: new Date().toISOString() });
    }
  };

  const addSubtask = () => {
    if (!detailTask || !detailSubtask.trim()) return;
    const st: SubTask = { id: `${Date.now()}`, title: detailSubtask.trim(), done: false };
    updateTask(detailTask.id, { subtasks: [...(detailTask.subtasks || []), st] });
    setDetailSubtask('');
    tap('light');
  };

  const toggleSubtask = (stId: string) => {
    if (!detailTask) return;
    const updated = (detailTask.subtasks || []).map(st => st.id === stId ? { ...st, done: !st.done } : st);
    updateTask(detailTask.id, { subtasks: updated });
    tap('light');
  };

  const deleteSubtask = (stId: string) => {
    if (!detailTask) return;
    const updated = (detailTask.subtasks || []).filter(st => st.id !== stId);
    updateTask(detailTask.id, { subtasks: updated });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <MiniAppShell title={tt('Tasks')} headerRight={<HeaderAddButton onPress={() => setShowAddSheet(true)} label={tt('Add task')} />}>
        {stats.open > 0 && (
          <MiniCommandDeck
            accent={accent}
            title={tt('Your execution queue')}
            subtitle={tt('Priorities, dates, action.')}
            metrics={[
              { label: tt('Open'), value: `${stats.open}`, detail: tt('active') },
              { label: tt('Today'), value: `${stats.dueToday}`, detail: tt('due now') },
              { label: tt('High'), value: `${stats.high}`, detail: tt('priority') },
            ]}
            chips={[tt('Plan next 3'), tt('Share progress'), tt('Break blockers')]}
          />
        )}
        
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 14, paddingHorizontal: 4 }}>
          {/* "Someday" (no date) and "Any Time" (everything) read as the same thing. */}
          {(['today', 'upcoming', 'any', 'someday', 'done'] as Filter[]).map(item => (
            <MiniChip
              key={item}
              accent={accent}
              label={tt({ any: 'All', today: 'Today', upcoming: 'Upcoming', someday: 'No date', done: 'Done' }[item])}
              active={filter === item}
              onPress={() => {
                tap('selection');
                setFilter(item);
              }}
            />
          ))}
          {filter !== 'done' && (
            <MiniChip
              accent={accent}
              label={sort === 'date' ? tt('Sort: Date') : tt('Sort: Priority')}
              active={false}
              onPress={() => { tap('selection'); setSort(sort === 'date' ? 'priority' : 'date'); }}
            />
          )}
        </ScrollView>

        {filter === 'done' && visible.length > 0 && (
          <Pressable onPress={clearDone} style={{ alignSelf: 'flex-end', paddingHorizontal: 8, paddingVertical: 6, marginBottom: 8 }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '700' }}>{tt('Clear completed')}</Text>
          </Pressable>
        )}

        <View style={{ gap: 10 }}>
          {visible.map(task => {
            const priorityMeta = PRIORITIES.find(item => item.id === task.priority) ?? PRIORITIES[1];
            const overdue = !task.done && !!task.due && task.due < todayDate;
            const pColor = colors[priorityMeta.tone];
            return (
              <Animated.View key={task.id} entering={animation(FadeIn.duration(160))} exiting={animation(FadeOut.duration(120))} layout={animation(Layout.duration(180))}>
                <GlassPanel variant="light" borderRadius={radius.xl} contentStyle={{ padding: 14 }}>
                  <Pressable onPress={() => openDetail(task)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <Pressable onPress={() => toggle(task)} hitSlop={8}>
                      {task.done ? <CheckCircle color={accent} size={ICON_SIZE.lg} weight="fill" /> : <CircleDashed color={colors.textMuted} size={ICON_SIZE.lg} />}
                    </Pressable>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: task.done ? colors.textMuted : colors.text, fontSize: 15, fontWeight: '800', textDecorationLine: task.done ? 'line-through' : 'none' }} numberOfLines={1}>
                        {task.title}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4, flexWrap: 'wrap' }}>
                        {task.reminderId && !task.done && <Bell color={accent} size={ICON_SIZE.xs} weight="fill" />}
                        {task.repeat && <ArrowsClockwise color={colors.textMuted} size={ICON_SIZE.xs} weight="bold" />}
                        {task.priority === 'urgent' && <WarningCircle color={pColor} size={ICON_SIZE.xs} weight="bold" />}
                        <Text style={{ color: overdue ? colors.danger : task.priority === 'urgent' ? pColor : colors.textMuted, fontSize: fontSizes.meta, fontWeight: overdue || task.priority === 'urgent' ? '700' : '500' }}>
                          {task.due ? `${overdue ? `${tt('Overdue')} · ` : ''}${dayLabel(task.due)}` : tt('No due date')}
                        </Text>
                        {task.alarmTime && <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>· {formatAlarmTime(task.alarmTime)}</Text>}
                        {!task.alarmTime && task.time && <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>· {formatTaskTime(task.time)}</Text>}
                        {task.subtasks && task.subtasks.length > 0 && (
                          <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>· {task.subtasks.filter(s => s.done).length}/{task.subtasks.length} steps</Text>
                        )}
                        {task.tags && task.tags.length > 0 && (
                          <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
                            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>·</Text>
                            {task.tags.slice(0, 2).map((t, i) => (
                              <Text key={i} style={{ color: accent, fontSize: fontSizes.caption, fontWeight: '700' }}>#{t}</Text>
                            ))}
                            {task.tags.length > 2 && <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>+{task.tags.length - 2}</Text>}
                          </View>
                        )}
                      </View>
                    </View>
                    <Flag color={pColor} size={ICON_SIZE.sm} weight={task.priority === 'low' ? 'regular' : 'fill'} />
                    <Pressable onPress={() => remove(task)} hitSlop={8}>
                      <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
                    </Pressable>
                  </Pressable>
                </GlassPanel>
              </Animated.View>
            );
          })}
          {visible.length === 0 && (
            <MiniEmptyState
              accent={accent}
              icon={<CheckCircle color={colors.textMuted} size={40} weight="duotone" />}
              title={filter === 'done' ? tt('Nothing completed yet') : filter === 'today' ? tt('Nothing due today') : tt('Nothing here')}
              subtitle={filter === 'done' ? tt('Tasks you finish show up here.') : tt('Add the next task that actually moves something forward.')}
            />
          )}
        </View>

        {/* Share, Compare and Post with nothing open shared "0 open tasks". */}
        {stats.open > 0 && <EdgeFeaturePanel
          appId="tasks"
          appName="Tasks"
          accent={accent}
          headline={tt('Turn intent into next actions')}
          caption={tt('Keep the next step visible, then share progress or ask Echo to break down blockers.')}
          metrics={[
            { label: tt('Open'), value: `${stats.open}` },
            { label: tt('Due today'), value: `${stats.dueToday}` },
            { label: tt('High priority'), value: `${stats.high}` },
          ]}
          prompt="Review my open tasks and help me pick the next 3 actions for today."
          shareText={`Tasks: ${stats.open} open, ${stats.dueToday} due today, ${stats.high} high priority.`}
          publishTitle="Task progress"
          publishBody={`I have ${stats.open} open tasks and ${stats.dueToday} due today.`}
        />}

        {/* Detail Modal */}
        <Modal visible={!!detailTask} animationType="slide" transparent={true} onRequestClose={closeDetail}>
          {detailTask && (
            <View style={{ flex: 1, backgroundColor: colors.isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
              <Pressable style={{ flex: 1 }} onPress={closeDetail} />
              <Animated.View entering={SlideInDown} exiting={SlideOutDown} style={{ backgroundColor: colors.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 24, paddingBottom: Platform.OS === 'ios' ? 48 : 24, maxHeight: '90%' }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
                  <View style={{ flex: 1, marginRight: 16 }}>
                    <Text style={{ fontSize: 24, fontWeight: '800', color: colors.text }}>{detailTask.title}</Text>
                    <Text style={{ fontSize: fontSizes.small, color: colors.textMuted, marginTop: 4 }}>Created {new Date(detailTask.createdAt).toLocaleDateString()}</Text>
                  </View>
                  <Pressable onPress={closeDetail} style={{ backgroundColor: colors.surfaceHover, padding: 8, borderRadius: radius.card }}>
                    <X color={colors.text} size={ICON_SIZE.md} weight="bold" />
                  </Pressable>
                </View>

                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 24 }}>
                  {/* Notes */}
                  <View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <NotePencil color={accent} size={18} weight="fill" />
                      <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text }}>{ttx('Notes')}</Text>
                    </View>
                    <TextInput
                      value={detailNotes}
                      onChangeText={setDetailNotes}
                      placeholder="Add details..."
                      placeholderTextColor={colors.textMuted}
                      style={{ backgroundColor: colors.surfaceHover, color: colors.text, padding: 16, borderRadius: radius.card, fontSize: 15, minHeight: 80 }}
                      multiline
                    />
                  </View>

                  {/* Properties (Priority, Due Date) */}
                  <View>
                    <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text, marginBottom: 12 }}>{ttx('Properties')}</Text>
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                      {PRIORITIES.map(p => {
                        const pColor = colors[p.tone];
                        return (
                          <Pressable key={p.id} onPress={() => updateTask(detailTask.id, { priority: p.id })}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: detailTask.priority === p.id ? pColor : colors.surfaceHover, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.md }}>
                              <Flag color={detailTask.priority === p.id ? colors.bg : pColor} size={ICON_SIZE.xs} weight="fill" />
                              <Text style={{ color: detailTask.priority === p.id ? colors.bg : colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700' }}>{p.label}</Text>
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                  
                  {/* Due Date & Reminders */}
                  <View>
                    <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text, marginBottom: 12 }}>{ttx('Schedule & Alarm')}</Text>

                    <View style={{ backgroundColor: colors.surfaceHover, borderRadius: radius.card, padding: 16 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Bell color={detailAlarm ? accent : colors.textMuted} size={18} weight={detailAlarm ? "fill" : "regular"} />
                          <Text style={{ fontSize: fontSizes.body, fontWeight: '600', color: colors.text }}>{ttx('Task Schedule')}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          {detailAlarm && (
                            <Pressable onPress={() => { setDetailAlarm(null); setShowAlarmPicker(false); updateTask(detailTask.id, { due: undefined }); }} style={{ padding: 6, backgroundColor: colors.surface, borderRadius: radius.sm }}>
                              <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
                            </Pressable>
                          )}
                          <Pressable onPress={() => {
                            if (!detailAlarm) {
                              setDetailAlarm({ hour: 9, minute: 0 });
                              if (!detailTask.due) updateTask(detailTask.id, { due: todayTaskDate() });
                            }
                            setShowAlarmPicker(!showAlarmPicker);
                          }} style={{ paddingHorizontal: 12, paddingVertical: 6, backgroundColor: detailAlarm ? accent : colors.surface, borderRadius: radius.sm }}>
                            <Text style={{ color: detailAlarm ? colors.bg : colors.text, fontWeight: '700' }}>
                              {detailAlarm ? `${detailAlarm.hour % 12 === 0 ? 12 : detailAlarm.hour % 12}:${detailAlarm.minute.toString().padStart(2, '0')} ${detailAlarm.hour >= 12 ? 'PM' : 'AM'}` : 'Set'}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  </View>

                  {/* Repeat + reminder lead time */}
                  <View style={{ gap: 12 }}>
                    <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text }}>{tt('Repeat')}</Text>
                    <OptionChips
                      options={[{ value: undefined as TaskRepeat | undefined, label: tt('Never') }, ...TASK_REPEATS.map(r => ({ value: r as TaskRepeat | undefined, label: tt(REPEAT_LABEL[r]) }))]}
                      value={detailTask.repeat}
                      onSelect={(r) => updateTask(detailTask.id, r && !detailTask.due ? { repeat: r, due: todayTaskDate() } : { repeat: r })}
                    />
                    {detailAlarm && (
                      <>
                        <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text, marginTop: 4 }}>{tt('Remind me')}</Text>
                        <OptionChips
                          options={REMIND_BEFORE_OPTIONS.map(m => ({ value: m as number, label: tt(remindLabel(m)) }))}
                          value={detailTask.remindBefore ?? 0}
                          onSelect={(m) => updateTask(detailTask.id, { remindBefore: m > 0 ? m : undefined })}
                        />
                      </>
                    )}
                  </View>

                  {/* Subtasks */}
                  <View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                      <CheckCircle color={accent} size={18} weight="fill" />
                      <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text }}>{ttx('Subtasks')}</Text>
                    </View>
                    <View style={{ gap: 8 }}>
                      {detailTask.subtasks?.map(st => (
                        <Animated.View key={st.id} entering={FadeIn} layout={Layout.springify()} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surfaceHover, padding: 12, borderRadius: radius.md }}>
                          <Pressable onPress={() => toggleSubtask(st.id)}>
                            {st.done ? <CheckCircle color={accent} size={ICON_SIZE.md} weight="fill" /> : <CircleDashed color={colors.textMuted} size={ICON_SIZE.md} />}
                          </Pressable>
                          <Text style={{ flex: 1, color: st.done ? colors.textMuted : colors.text, fontSize: 15, textDecorationLine: st.done ? 'line-through' : 'none' }}>
                            {st.title}
                          </Text>
                          <Pressable onPress={() => deleteSubtask(st.id)}>
                            <X color={colors.textMuted} size={ICON_SIZE.sm} />
                          </Pressable>
                        </Animated.View>
                      ))}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                        <TextInput
                          value={detailSubtask}
                          onChangeText={setDetailSubtask}
                          placeholder="Add subtask..."
                          placeholderTextColor={colors.textMuted}
                          style={{ flex: 1, backgroundColor: colors.surfaceHover, color: colors.text, paddingHorizontal: 16, paddingVertical: 12, borderRadius: radius.md, fontSize: 15 }}
                          onSubmitEditing={addSubtask}
                        />
                        <Pressable onPress={addSubtask} style={{ backgroundColor: accent, padding: 12, borderRadius: radius.md }}>
                          <Plus color={colors.bg} size={ICON_SIZE.sm} weight="bold" />
                        </Pressable>
                      </View>
                    </View>
                  </View>

                  {/* Tags */}
                  <View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <Tag color={accent} size={18} weight="fill" />
                      <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text }}>{ttx('Tags (comma separated)')}</Text>
                    </View>
                    <TextInput
                      value={detailTags}
                      onChangeText={setDetailTags}
                      placeholder="work, personal, grocery"
                      placeholderTextColor={colors.textMuted}
                      style={{ backgroundColor: colors.surfaceHover, color: colors.text, padding: 16, borderRadius: radius.card, fontSize: 15 }}
                    />
                  </View>

                </ScrollView>
              </Animated.View>
            </View>
          )}
        </Modal>

        {/* Premium Alarm Picker Modal */}
        <Modal visible={showAlarmPicker} animationType="fade" transparent={true} onRequestClose={() => setShowAlarmPicker(false)}>
          <View style={{ flex: 1, backgroundColor: colors.isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
            <Pressable style={{ flex: 1 }} onPress={() => setShowAlarmPicker(false)} />
            <Animated.View entering={SlideInDown.duration(300).springify()} exiting={SlideOutDown.duration(200)} style={{ backgroundColor: colors.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 24, paddingBottom: Platform.OS === 'ios' ? 48 : 24 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>{ttx('Set Alarm')}</Text>
                <Pressable onPress={() => setShowAlarmPicker(false)} style={{ backgroundColor: colors.surfaceHover, padding: 8, borderRadius: radius.card }}>
                  <X color={colors.text} size={ICON_SIZE.md} weight="bold" />
                </Pressable>
              </View>
              
              <View style={{ backgroundColor: colors.surface, borderRadius: radius.xl, padding: 16, marginBottom: 24, borderWidth: 1, borderColor: colors.glassBorder }}>
                {detailAlarm && detailTask && (
                  <DateTimePicker 
                    value={{ date: detailTask.due || todayTaskDate(), hour: detailAlarm.hour, minute: detailAlarm.minute }} 
                    onChange={(val) => {
                      updateTask(detailTask.id, { due: val.date });
                      setDetailAlarm({ hour: val.hour, minute: val.minute });
                    }} 
                  />
                )}
              </View>
              
              <Pressable 
                onPress={() => setShowAlarmPicker(false)}
                style={({ pressed }) => ({ 
                  backgroundColor: accent, 
                  paddingVertical: 18, 
                  borderRadius: radius.xl, 
                  alignItems: 'center',
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Text style={{ color: colors.bg, fontSize: 18, fontWeight: '700' }}>{ttx('Save Alarm')}</Text>
              </Pressable>
            </Animated.View>
          </View>
        </Modal>

      </MiniAppShell>
      

      {/* Bottom Sheet */}
      <BottomSheet visible={showAddSheet} onClose={() => setShowAddSheet(false)} form>
      
      <TextInput
        value={title}
        onChangeText={setTitle}
        placeholder={tt('What needs to be done?')}
        placeholderTextColor={colors.textMuted}
        style={{ color: colors.text, fontSize: 24, fontWeight: '800', marginBottom: typed?.matched && !alarmTime ? 8 : 24 }}
        returnKeyType="done"
        autoFocus
        onSubmitEditing={() => { add(); setShowAddSheet(false); }}
      />
      {/* What was understood from the typed words, before it is saved. */}
      {typed?.matched && !alarmTime && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 20 }}>
          <Bell color={accent} size={ICON_SIZE.xs} weight="fill" />
          <Text style={{ color: accent, fontSize: fontSizes.small, fontWeight: '700' }}>
            {[dayLabel(typed.due), typed.alarmTime ? formatAlarmTime(typed.alarmTime) : null, typed.repeat ? tt(REPEAT_LABEL[typed.repeat]) : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
      )}
      
      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 0.5 }}>{tt('Priority')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
        {PRIORITIES.map(item => {
          const pColor = colors[item.tone];
          return (
            <Pressable key={item.id} onPress={() => setPriority(item.id)}>
              <View style={{ borderRadius: radius.full, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: priority === item.id ? pColor : colors.surfaceHover, borderWidth: priority === item.id ? 0 : 1, borderColor: colors.border }}>
                <Text style={{ color: priority === item.id ? colors.bg : colors.textSecondary, fontSize: fontSizes.label, fontWeight: '800' }}>{tt(item.label)}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      
      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 0.5 }}>{tt('Schedule & Alarm')}</Text>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: showAddPicker ? 16 : 32 }}>
        <Pressable onPress={() => {
          if (!showAddPicker && !alarmTime) {
            setAlarmTime({ hour: 9, minute: 0 });
            setDue(todayTaskDate());
          }
          setShowAddPicker(!showAddPicker);
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radius.full, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: alarmTime ? accent : colors.surfaceHover, borderWidth: alarmTime ? 0 : 1, borderColor: colors.border }}>
            <Bell color={alarmTime ? colors.bg : colors.textSecondary} size={ICON_SIZE.sm} weight={alarmTime ? "fill" : "regular"} />
            <Text style={{ color: alarmTime ? colors.bg : colors.textSecondary, fontSize: fontSizes.label, fontWeight: '800' }}>
              {alarmTime ? `Scheduled: ${formatAlarmTime(alarmTime)}` : tt('Set Schedule...')}
            </Text>
          </View>
        </Pressable>
        {alarmTime && (
          <Pressable onPress={() => { setAlarmTime(null); setShowAddPicker(false); }}>
            <View style={{ borderRadius: radius.full, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.surfaceHover, borderWidth: 1, borderColor: colors.border }}>
              <X color={colors.textSecondary} size={ICON_SIZE.sm} weight="bold" />
            </View>
          </Pressable>
        )}
      </View>

      {showAddPicker && alarmTime && due && (
        <View style={{ marginVertical: 8, marginBottom: 32 }}>
          <DateTimePicker 
            value={{ date: due, hour: alarmTime.hour, minute: alarmTime.minute }} 
            onChange={(val) => {
              setDue(val.date);
              setAlarmTime({ hour: val.hour, minute: val.minute });
            }} 
          />
        </View>
      )}

      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 0.5 }}>{tt('Repeat')}</Text>
      <View style={{ marginBottom: 24 }}>
        <OptionChips
          options={[{ value: undefined as TaskRepeat | undefined, label: tt('Never') }, ...TASK_REPEATS.map(r => ({ value: r as TaskRepeat | undefined, label: tt(REPEAT_LABEL[r]) }))]}
          value={repeat ?? typed?.repeat}
          onSelect={setRepeat}
        />
      </View>

      {(alarmTime || typed?.alarmTime) && (
        <>
          <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 0.5 }}>{tt('Remind me')}</Text>
          <View style={{ marginBottom: 32 }}>
            <OptionChips options={REMIND_BEFORE_OPTIONS.map(m => ({ value: m as number, label: tt(remindLabel(m)) }))} value={remindBefore} onSelect={setRemindBefore} />
          </View>
        </>
      )}

      <Pressable onPress={() => { add(); setShowAddSheet(false); }}>
        <View style={{ height: 56, borderRadius: radius.xl, backgroundColor: accent, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10, elevation: 5 }}>
          <Plus color={colors.bg} size={ICON_SIZE.md} weight="bold" />
          <Text style={{ color: colors.bg, fontSize: 17, fontWeight: '900' }}>{tt('Create Task')}</Text>
        </View>
      </Pressable>
      </BottomSheet>

      {/* A spoken reminder is shown here first. An unsaid am or pm is offered both ways. */}
      <ActionSheet
        visible={!!pendingVoice}
        onClose={() => setPendingVoice(null)}
        title={tt('Set this reminder?')}
        subtitle={pendingVoice && pendingVoice.alarmTime
          ? `${pendingVoice.title} · ${dayLabel(pendingVoice.due)}, ${formatAlarmTime(pendingVoice.alarmTime)}`
          : undefined}
        actions={pendingVoice && pendingVoice.alarmTime ? [
          {
            key: 'set',
            label: `${tt('Set reminder')} · ${formatAlarmTime(pendingVoice.alarmTime)}`,
            onPress: () => { void commitVoiceReminder(pendingVoice, pendingVoice.alarmTime as AlarmTime); },
          },
          ...(pendingVoice.alternative ? [{
            key: 'other',
            label: `${tt('Make it')} ${formatAlarmTime(pendingVoice.alternative)}`,
            onPress: () => { void commitVoiceReminder(pendingVoice, pendingVoice.alternative as AlarmTime); },
          }] : []),
        ] : []}
      />
    </View>
  );
}
