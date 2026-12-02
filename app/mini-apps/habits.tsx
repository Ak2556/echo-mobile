import React, { useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import {
  View, Text, TextInput, Pressable, Modal, StyleSheet, Image, ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown, SlideInDown, SlideOutDown, FadeIn, FadeOut } from 'react-native-reanimated';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Plus, Minus, CheckCircle, CircleDashed, Fire, X, Camera, Images, Clock, NotePencil, Bell } from 'phosphor-react-native';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { HabitMarkerIcon, habitMarkerLabel } from '../../components/mini-apps/HabitMarkerIcon';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { EdgeFeaturePanel } from '../../components/mini-apps/EdgeFeaturePanel';
import { MiniEmptyState } from '../../components/mini-apps/MiniKit';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { useTheme } from '../../lib/ui/theme';
import { useI18n, ttx } from '../../lib/i18n/i18n';
import { showToast } from '../../components/ui/Toast';
import {
  HABIT_COLORS, HABIT_MARKERS, Habit, HabitCheckIn, checkInFor, formatCheckInTime,
  getHabitStreak, isScheduledOn, dayCountFor, STREAK_MILESTONES,
  loadHabits, saveHabits, setCheckInDetails, thisWeekCount, todayStr, withCompletion, isWeeklyGoalHabit,
} from '../../lib/mini-apps/habits';
import { syncHabitReminders, cancelHabitReminders } from '../../lib/mini-apps/habitReminders';
import { localDayKey } from '../../lib/core/localDate';
import { HabitDetail } from '../../components/mini-apps/HabitDetail';
import { TimePicker } from '../../components/ui/TimePicker';
import { DateTimePicker } from '../../components/ui/DateTimePicker';

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const GOAL_OPTIONS = [1, 2, 3, 4, 5, 6, 7];
const REMINDER_OPTIONS: { label: string; value: { hour: number; minute: number } | null }[] = [
  { label: 'None', value: null },
  { label: '8:00', value: { hour: 8, minute: 0 } },
  { label: '13:00', value: { hour: 13, minute: 0 } },
  { label: '18:00', value: { hour: 18, minute: 0 } },
  { label: '21:00', value: { hour: 21, minute: 0 } },
];

/** 12-week completion heatmap, GitHub style: columns = weeks, rows = days. */
function Heatmap({ habit, colors }: { habit: Habit; colors: any }) {
  const done = new Set(habit.completedDates);
  const today = new Date();
  const weeks = 12;
  // Start from the Monday `weeks-1` weeks back.
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - (weeks - 1) * 7);
  const cols = Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const cell = new Date(start); cell.setDate(start.getDate() + w * 7 + d);
      return localDayKey(cell);
    }),
  );
  const todayIso = todayStr();
  return (
    <View style={{ flexDirection: 'row', gap: 3, marginTop: 12, justifyContent: 'center' }}>
      {cols.map((col, w) => (
        <View key={w} style={{ gap: 3 }}>
          {col.map(date => {
            const future = date > todayIso;
            return (
              <View
                key={date}
                style={{
                  width: 11, height: 11, borderRadius: 3,
                  backgroundColor: future
                    ? 'transparent'
                    : done.has(date)
                      ? habit.color
                      : (colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)'),
                }}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}

function WeekRow({ habit, colors, onDayPress }: { habit: Habit; colors: any; onDayPress: (date: string) => void }) {
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today); d.setDate(today.getDate() - 6 + i);
    return localDayKey(d);
  });
  return (
    <View style={{ flexDirection: 'row', gap: 4, marginTop: 10 }}>
      {days.map((dateStr, i) => {
        const done = habit.completedDates.includes(dateStr);
        const isToday = dateStr === todayStr();
        const entry = checkInFor(habit, dateStr);
        const hasProof = !!(entry?.note || entry?.photoUri);
        const scheduled = isScheduledOn(habit, dateStr);
        return (
          <Pressable key={i} onPress={dateStr <= todayStr() ? () => onDayPress(dateStr) : undefined} style={{ flex: 1 }}>
            <View style={{ alignItems: 'center', gap: 4, opacity: scheduled ? 1 : 0.3 }}>
              <Text style={{ color: isToday ? habit.color : colors.textMuted, fontSize: 10, fontWeight: isToday ? '700' : '400' }}>
                {DAYS[new Date(dateStr + 'T12:00:00').getDay()]}
              </Text>
              <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: done ? habit.color : 'transparent', borderWidth: 1.5, borderColor: done ? habit.color : isToday ? habit.color + '55' : colors.glassBorder, alignItems: 'center', justifyContent: 'center' }}>
                {done && <CheckCircle color={colors.bgPure} size={ICON_SIZE.xs} weight="fill" />}
              </View>
              <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: hasProof ? habit.color : 'transparent' }} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Persist a picked image outside the picker cache so it survives restarts. */
async function stashProofPhoto(habitId: string, date: string, srcUri: string): Promise<string> {
  const dir = `${FileSystem.documentDirectory}habit-proof/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const dest = `${dir}${habitId}-${date}-${Date.now()}.jpg`;
  await FileSystem.copyAsync({ from: srcUri, to: dest });
  return dest;
}

function ProofModal({ habit, date, onSaved, onClose, onMarkNotDone }: {
  habit: Habit; date: string; onSaved: (h: Habit) => void; onClose: () => void; onMarkNotDone: () => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
  const insets = useSafeAreaInsets();
  const entry: HabitCheckIn | undefined = checkInFor(habit, date);
  const [note, setNote] = useState(entry?.note ?? '');
  const [photoUri, setPhotoUri] = useState(entry?.photoUri ?? '');
  const [photoOk, setPhotoOk] = useState(true);
  const isToday = date === todayStr();
  const dayLabel = isToday ? tt('Today') : new Date(date + 'T12:00:00').toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const pick = async (source: 'camera' | 'library') => {
    try {
      const perm = source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { showToast(tt('Permission needed to add a photo'), tt('Photos')); return; }
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ quality: 0.6 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const stashed = await stashProofPhoto(habit.id, date, result.assets[0].uri);
      setPhotoUri(stashed);
      setPhotoOk(true);
    } catch {
      showToast(tt('Could not add the photo'), tt('Error'));
    }
  };

  const save = async () => {
    try {
      const updated = await setCheckInDetails(habit.id, date, {
        note: note.trim() || undefined,
        photoUri: photoUri || undefined,
      });
      onSaved(updated);
      showToast(tt('Check-in saved'), tt('Saved'));
      onClose();
    } catch {
      showToast(tt('Could not save'), tt('Error'));
    }
  };

  const pickBtn = (label: string, icon: React.ReactNode, source: 'camera' | 'library') => (
    <Pressable onPress={() => pick(source)} style={{ flex: 1 }}>
      <View style={{ alignItems: 'center', gap: 6, paddingVertical: 18, borderRadius: radius.card, borderWidth: 1, borderColor: habit.color + '55', borderStyle: 'dashed', backgroundColor: habit.color + '0C' }}>
        {icon}
        <Text style={{ color: habit.color, fontWeight: '700', fontSize: fontSizes.small }}>{label}</Text>
      </View>
    </Pressable>
  );

  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800' }}>{habit.name}</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 1 }}>{dayLabel}</Text>
          </View>
          <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light"><X color={colors.textMuted} size={22} /></AnimatedPressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 22 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          {entry?.at ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Clock color={habit.color} size={ICON_SIZE.sm} weight="fill" />
              <Text style={{ color: colors.textSecondary, fontSize: fontSizes.label }}>
                {tt('Checked off at')} <Text style={{ color: colors.text, fontWeight: '700' }}>{formatCheckInTime(entry.at)}</Text>
              </Text>
            </View>
          ) : null}

          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('NOTE')}</Text>
            <TextInput
              value={note} onChangeText={setNote} multiline
              placeholder={tt('How did it go? What did you do?')}
              placeholderTextColor={colors.textMuted}
              style={{ color: colors.text, fontSize: 15, minHeight: 84, textAlignVertical: 'top', backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 16, paddingVertical: 14 }}
            />
          </View>

          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('PHOTO PROOF')}</Text>
            {photoUri && photoOk ? (
              <View>
                <Image
                  source={{ uri: photoUri }}
                  onError={() => setPhotoOk(false)}
                  style={{ width: '100%', height: 220, borderRadius: radius.card, backgroundColor: colors.surface }}
                  resizeMode="cover"
                />
                <AnimatedPressable onPress={() => setPhotoUri('')} scaleValue={0.9} haptic="light" style={{ position: 'absolute', top: 10, right: 10, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: radius.card, padding: 7 }}>
                  <X color={colors.bgPure} size={ICON_SIZE.sm} weight="bold" />
                </AnimatedPressable>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {pickBtn(tt('Take photo'), <Camera color={habit.color} size={22} weight="fill" />, 'camera')}
                {pickBtn(tt('Choose photo'), <Images color={habit.color} size={22} weight="fill" />, 'library')}
              </View>
            )}
            {photoUri && !photoOk ? (
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 8 }}>
                {tt('This photo lives on another device.')}
              </Text>
            ) : null}
          </View>

          <AnimatedPressable onPress={save} scaleValue={0.96} haptic="medium" style={{ backgroundColor: habit.color, borderRadius: radius.card, paddingVertical: 16, alignItems: 'center', shadowColor: habit.color, shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}>
            <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: fontSizes.body }}>{tt('Save')}</Text>
          </AnimatedPressable>
          <Pressable onPress={onMarkNotDone} accessibilityRole="button" style={{ alignItems: 'center', paddingVertical: 8 }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '700' }}>{tt('Mark as not done')}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function AddHabitModal({ initial, onSave, onClose }: {
  initial?: Habit | null;
  onSave: (h: Habit) => void;
  onClose: () => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
  const insets = useSafeAreaInsets();
    const [name, setName] = useState(initial?.name ?? '');
  const [marker, setMarker] = useState(initial?.marker ?? HABIT_MARKERS[0]);
  const [color, setColor] = useState(initial?.color ?? colors.accent);
  const [goal, setGoal] = useState(initial?.weeklyGoal ?? 7);
  const [reminder, setReminder] = useState<{ date: string; hour: number; minute: number } | null>(
    initial?.reminder ? { date: todayStr(), hour: initial.reminder.hour, minute: initial.reminder.minute } : null
  );
  const [alarmTime, setAlarmTime] = useState<{ hour: number; minute: number } | null>(initial?.alarmTime ?? null);
  const [showAlarmPicker, setShowAlarmPicker] = useState(false);
  const [showReminderPicker, setShowReminderPicker] = useState(false);
  const [days, setDays] = useState<number[]>(initial?.scheduledDays ?? [0, 1, 2, 3, 4, 5, 6]);
  const [target, setTarget] = useState(initial?.dailyTarget ?? 1);
  const [timeOfDay, setTimeOfDay] = useState<'morning' | 'afternoon' | 'evening' | 'any'>(initial?.timeOfDay ?? 'any');

  const toggleDay = (d: number) => {
    setDays(prev => {
      const next = prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d].sort();
      return next.length === 0 ? prev : next; // at least one day
    });
  };

  const submit = () => {
    if (!name.trim()) { showToast(tt('Enter a habit name'), tt('Error')); return; }
    onSave({
      id: initial?.id ?? Date.now().toString(),
      name: name.trim(), marker, color,
      completedDates: initial?.completedDates ?? [],
      log: initial?.log ?? [],
      dayCounts: initial?.dayCounts,
      archived: initial?.archived,
      weeklyGoal: goal === 7 ? undefined : goal,
      reminder: reminder ? { hour: reminder.hour, minute: reminder.minute } : null,
      alarmTime,
      scheduledDays: days.length === 7 ? undefined : days,
      dailyTarget: target > 1 ? target : undefined,
      createdAt: initial?.createdAt ?? new Date().toISOString(),
      timeOfDay,
    });
    onClose();
  };

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 100, elevation: 100 }]}>
      <Animated.View entering={FadeIn} exiting={FadeOut} style={StyleSheet.absoluteFill}>
        <Pressable onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]} />
      </Animated.View>
      <Animated.View 
        entering={SlideInDown.springify().damping(20).stiffness(90)} 
        exiting={SlideOutDown} 
        style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '90%', backgroundColor: colors.bg, borderTopLeftRadius: 32, borderTopRightRadius: 32, shadowColor: colors.bgPure, shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: -10 } }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, paddingTop: 24, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
          <Text style={{ color: colors.text, fontSize: 22, fontWeight: '800', flex: 1 }}>{initial ? tt('Edit Habit') : tt('New Habit')}</Text>
          <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light" style={{ width: 36, height: 36, borderRadius: radius.card, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)', alignItems: 'center', justifyContent: 'center' }}>
            <X color={colors.textMuted} size={ICON_SIZE.md} weight="bold" />
          </AnimatedPressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 24, gap: 28, paddingBottom: insets.bottom + 40 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('HABIT NAME')}</Text>
            <TextInput value={name} onChangeText={setName} placeholder={tt('e.g. Drink water, Exercise…')} placeholderTextColor={colors.textMuted} autoFocus style={{ color: colors.text, fontSize: fontSizes.body, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 16, paddingVertical: 14 }} />
          </View>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('ICON')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {HABIT_MARKERS.map(e => (
                <Pressable key={e} onPress={() => setMarker(e)} accessibilityRole="button" accessibilityLabel={tt(habitMarkerLabel(e))} accessibilityState={{ selected: marker === e }}>
                  <View style={{ width: 48, height: 48, borderRadius: radius.card, backgroundColor: marker === e ? color + '22' : (colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'), borderWidth: marker === e ? 2 : StyleSheet.hairlineWidth, borderColor: marker === e ? color : colors.glassBorder, alignItems: 'center', justifyContent: 'center' }}>
                    <HabitMarkerIcon marker={e} color={marker === e ? color : colors.textMuted} size={22} />
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('COLOR')}</Text>
            <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
              {HABIT_COLORS.map(c => (
                <Pressable key={c} onPress={() => setColor(c)}>
                  <View style={{ width: 36, height: 36, borderRadius: radius.card, backgroundColor: c, borderWidth: color === c ? 3 : 0, borderColor: colors.bgPure, transform: [{ scale: color === c ? 1.15 : 1 }] }} />
                </Pressable>
              ))}
            </View>
          </View>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('WHICH DAYS')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {WEEKDAY_LABELS.map((label, d) => {
                const active = days.includes(d);
                return (
                  <Pressable key={d} onPress={() => toggleDay(d)} style={{ flex: 1 }}>
                    <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: active ? color : (colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'), borderWidth: StyleSheet.hairlineWidth, borderColor: active ? 'transparent' : colors.glassBorder }}>
                      <Text style={{ color: active ? colors.bgPure : colors.textMuted, fontWeight: '700', fontSize: 12.5 }}>{label}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('TIMES PER DAY')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <AnimatedPressable onPress={() => setTarget(t => Math.max(1, t - 1))} scaleValue={0.85} haptic="light" style={{ backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)', borderRadius: radius.md, padding: 11 }}>
                <Minus color={colors.text} size={ICON_SIZE.sm} weight="bold" />
              </AnimatedPressable>
              <View style={{ minWidth: 70, alignItems: 'center' }}>
                <Text style={{ color: colors.text, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{target}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{target === 1 ? tt('simple check') : tt('taps to complete')}</Text>
              </View>
              <AnimatedPressable onPress={() => setTarget(t => Math.min(20, t + 1))} scaleValue={0.85} haptic="light" style={{ backgroundColor: color, borderRadius: radius.md, padding: 11 }}>
                <Plus color={colors.bgPure} size={ICON_SIZE.sm} weight="bold" />
              </AnimatedPressable>
            </View>
          </View>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('TIMES PER WEEK')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {GOAL_OPTIONS.map(g => (
                <Pressable key={g} onPress={() => setGoal(g)} style={{ flex: 1 }}>
                  <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: goal === g ? color : (colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'), borderWidth: StyleSheet.hairlineWidth, borderColor: goal === g ? 'transparent' : colors.glassBorder }}>
                    <Text style={{ color: goal === g ? colors.bgPure : colors.text, fontWeight: '700', fontSize: fontSizes.small }}>{g === 7 ? tt('Daily') : g}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
                    <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('TIME OF DAY')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {['any', 'morning', 'afternoon', 'evening'].map(tod => {
                const active = timeOfDay === tod;
                return (
                  <Pressable key={tod} onPress={() => setTimeOfDay(tod as any)} style={{ flex: 1 }}>
                    <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: active ? color : (colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'), borderWidth: 1, borderColor: active ? 'transparent' : colors.glassBorder }}>
                      <Text style={{ color: active ? colors.bgPure : colors.text, fontWeight: '700', fontSize: 12.5, textTransform: 'capitalize' }}>{tt(tod)}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('DAILY REMINDER')}</Text>
            <View style={{ backgroundColor: colors.surfaceHover, borderRadius: radius.card, padding: 16, borderWidth: 1, borderColor: colors.glassBorder }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Bell color={reminder ? color : colors.textMuted} size={18} weight={reminder ? "fill" : "regular"} />
                  <Text style={{ fontSize: fontSizes.body, fontWeight: '600', color: colors.text }}>{ttx('Daily Reminder Time')}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {reminder && (
                    <Pressable onPress={() => { setReminder(null); setShowReminderPicker(false); }} style={{ padding: 6, backgroundColor: colors.surface, borderRadius: 8 }}>
                      <X color={colors.textMuted} size={ICON_SIZE.sm} />
                    </Pressable>
                  )}
                  <Pressable onPress={() => {
                    if (!reminder) setReminder({ date: todayStr(), hour: 9, minute: 0 });
                    setShowReminderPicker(!showReminderPicker);
                  }} style={{ paddingHorizontal: 12, paddingVertical: 6, backgroundColor: reminder ? color : colors.surface, borderRadius: 8 }}>
                    <Text style={{ color: reminder ? colors.bgPure : colors.text, fontWeight: '700' }}>
                      {reminder ? `${reminder.hour % 12 === 0 ? 12 : reminder.hour % 12}:${reminder.minute.toString().padStart(2, '0')} ${reminder.hour >= 12 ? 'PM' : 'AM'}` : 'Set'}
                    </Text>
                  </Pressable>
                </View>
              </View>
              {showReminderPicker && reminder && (
                <View style={{ marginTop: 16 }}>
                  <DateTimePicker value={reminder} onChange={setReminder} />
                </View>
              )}
            </View>
          </View>
          
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('CUSTOM ALARM')}</Text>
            <View style={{ backgroundColor: colors.surfaceHover, borderRadius: radius.card, padding: 16, borderWidth: 1, borderColor: colors.glassBorder }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Bell color={alarmTime ? color : colors.textMuted} size={18} weight={alarmTime ? "fill" : "regular"} />
                  <Text style={{ fontSize: fontSizes.body, fontWeight: '600', color: colors.text }}>{ttx('Apple Alarm Style Picker')}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {alarmTime && (
                    <Pressable onPress={() => { setAlarmTime(null); setShowAlarmPicker(false); }} style={{ padding: 6, backgroundColor: colors.surface, borderRadius: 8 }}>
                      <X color={colors.textMuted} size={ICON_SIZE.sm} />
                    </Pressable>
                  )}
                  <Pressable onPress={() => {
                    if (!alarmTime) setAlarmTime({ hour: 9, minute: 0 });
                    setShowAlarmPicker(!showAlarmPicker);
                  }} style={{ paddingHorizontal: 12, paddingVertical: 6, backgroundColor: alarmTime ? color : colors.surface, borderRadius: 8 }}>
                    <Text style={{ color: alarmTime ? colors.bgPure : colors.text, fontWeight: '700' }}>
                      {alarmTime ? `${alarmTime.hour % 12 === 0 ? 12 : alarmTime.hour % 12}:${alarmTime.minute.toString().padStart(2, '0')} ${alarmTime.hour >= 12 ? 'PM' : 'AM'}` : 'Set'}
                    </Text>
                  </Pressable>
                </View>
              </View>
              {showAlarmPicker && alarmTime && (
                <View style={{ marginTop: 16 }}>
                  <TimePicker value={alarmTime} onChange={setAlarmTime} />
                </View>
              )}
            </View>
          </View>
          
          <AnimatedPressable onPress={submit} scaleValue={0.96} haptic="medium" style={{ backgroundColor: color, borderRadius: radius.card, paddingVertical: 16, alignItems: 'center', shadowColor: color, shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}>
            <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: fontSizes.body }}>{initial ? tt('Save Changes') : tt('Add Habit')}</Text>
          </AnimatedPressable>
        </ScrollView>
      </Animated.View>
    </View>
  );
}

export default function HabitsApp() {
  const { colors, font, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
    const [habits, setHabits] = useState<Habit[]>([]);
  const { vAction, vValue } = useLocalSearchParams<{ vAction?: string; vValue?: string }>();
  const didVoiceRef = React.useRef(false);
  useFocusEffect(
    React.useCallback(() => {
      loadHabits().then((loaded) => {
        // Voice: "add habit meditate" navigates here with ?vAction=add&vValue=…
        const a = typeof vAction === 'string' ? vAction.toLowerCase() : '';
        const text = typeof vValue === 'string' ? vValue.trim() : '';
        if (!didVoiceRef.current && a === 'add' && text) {
          didVoiceRef.current = true;
          const habit: Habit = {
            id: `${Date.now()}`, name: text, marker: HABIT_MARKERS[0], color: HABIT_COLORS[0],
            completedDates: [], log: [], reminder: null, createdAt: new Date().toISOString(),
          };
          const next = [habit, ...loaded];
          setHabits(next);
          void saveHabits(next);
        } else {
          setHabits(loaded);
        }
      });
    }, [vAction, vValue]),
  );
  const [showAdd, setShowAdd] = useState(false);
  const [proof, setProof] = useState<{ habitId: string; date: string } | null>(null);
  const today = todayStr();

  const active = habits.filter(h => !h.archived);
  const archived = habits.filter(h => h.archived);
  const dueToday = active.filter(h => isScheduledOn(h, today));
  // Every active habit stays on screen. A habit set for Mon/Wed/Fri used to vanish on Tuesday (and
  // the whole screen went blank if nothing was due); now it shows greyed as a rest day, after the
  // ones due today.
  const dueFirst = (list: Habit[]) => [...list].sort((a, b) => Number(isScheduledOn(b, today)) - Number(isScheduledOn(a, today)));
  const habitsMorning = dueFirst(active.filter(h => h.timeOfDay === 'morning'));
  const habitsAfternoon = dueFirst(active.filter(h => h.timeOfDay === 'afternoon'));
  const habitsEvening = dueFirst(active.filter(h => h.timeOfDay === 'evening'));
  const habitsAny = dueFirst(active.filter(h => h.timeOfDay === 'any' || !h.timeOfDay));
  const doneToday = dueToday.filter(h => h.completedDates.includes(today)).length;
  const pct = dueToday.length > 0 ? Math.round((doneToday / dueToday.length) * 100) : 0;
  const bestStreak = active.reduce((max, habit) => Math.max(max, getHabitStreak(habit)), 0);
  const proofCount = active.reduce((sum, habit) => sum + (habit.log ?? []).filter(entry => entry.note || entry.photoUri).length, 0);

  // One tap = one increment; quantity habits complete at their target, and a
  // tap on a completed day unchecks/resets it.
  const restoreHabit = (before: Habit) => {
    setHabits(prev => {
      const next = prev.map(h => h.id === before.id ? before : h);
      void saveHabits(next);
      return next;
    });
  };

  // Tick off, or take back, any past day (a missed check-in was impossible to fix before).
  const tapDay = (habitId: string, date: string) => {
    const habit = habits.find(h => h.id === habitId);
    if (!habit || date > today) return;
    if (habit.completedDates.includes(date)) { setProof({ habitId, date }); return; }
    const updated = habits.map(h => h.id === habitId ? withCompletion(h, date, true) : h);
    setHabits(updated); void saveHabits(updated);
    const label = date === today ? tt('Today') : new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    showToast(`${habit.name} · ${label} ${tt('marked done')}`, '✓', { label: tt('Undo'), onPress: () => restoreHabit(habit) });
  };

  const markNotDone = (habitId: string, date: string) => {
    const habit = habits.find(h => h.id === habitId);
    if (!habit) return;
    const updated = habits.map(h => h.id === habitId ? withCompletion(h, date, false) : h);
    setHabits(updated); void saveHabits(updated);
    setProof(null);
    showToast(tt('Check-in removed'), '', { label: tt('Undo'), onPress: () => restoreHabit(habit) });
  };

  const bumpHabit = (id: string) => {
    let milestone: { streak: number; name: string } | null = null;
    let unchecked: Habit | null = null;
    const updated = habits.map(h => {
      if (h.id !== id) return h;
      const target = h.dailyTarget ?? 1;
      const cur = dayCountFor(h, today);
      if (cur >= target) {
        unchecked = h;
        return {
          ...h,
          completedDates: h.completedDates.filter(d => d !== today),
          dayCounts: h.dailyTarget ? { ...(h.dayCounts ?? {}), [today]: 0 } : h.dayCounts,
          log: (h.log ?? []).filter(entry => entry.date !== today),
        };
      }
      const next = cur + 1;
      const nowDone = next >= target;
      const result: Habit = {
        ...h,
        dayCounts: h.dailyTarget ? { ...(h.dayCounts ?? {}), [today]: next } : h.dayCounts,
        completedDates: nowDone ? [...h.completedDates, today] : h.completedDates,
        log: nowDone
          ? [...(h.log ?? []).filter(entry => entry.date !== today), { date: today, at: new Date().toISOString() }]
          : h.log,
      };
      if (nowDone) {
        const s = getHabitStreak(result);
        if (STREAK_MILESTONES.includes(s)) milestone = { streak: s, name: result.name };
      }
      return result;
    });
    setHabits(updated); saveHabits(updated);
    // Tapping a finished habit un-checks it (and zeroes a quantity habit's count). Easy to do by accident.
    if (unchecked) {
      const before = unchecked as Habit;
      showToast(`${before.name} ${tt('unchecked')}`, '', { label: tt('Undo'), onPress: () => restoreHabit(before) });
    }
    if (milestone) {
      const m = milestone as { streak: number; name: string };
      showToast(`🎉 ${m.streak}-day streak — ${m.name}!`, 'Streak');
    }
  };

  const onProofSaved = (updated: Habit) => {
    setHabits(habits.map(h => h.id === updated.id ? updated : h));
  };

  const saveHabit = (h: Habit) => {
    const exists = habits.some(x => x.id === h.id);
    const updated = exists ? habits.map(x => x.id === h.id ? h : x) : [h, ...habits];
    setHabits(updated); saveHabits(updated);
    void syncHabitReminders(h);
    showToast(exists ? tt('Habit updated') : `${h.name} ${tt('added')}`, tt('Saved'));
  };

  const deleteHabit = (id: string) => {
    const updated = habits.filter(h => h.id !== id);
    setHabits(updated); saveHabits(updated);
    void cancelHabitReminders(id);
    setDetailId(null);
  };

  const toggleArchive = (id: string) => {
    const updated = habits.map(h => h.id === id ? { ...h, archived: !h.archived } : h);
    setHabits(updated); saveHabits(updated);
    // An archived habit must stop reminding; unarchiving brings the reminders back.
    const changed = updated.find(h => h.id === id);
    if (changed) void syncHabitReminders(changed);
  };

  const [heatmapFor, setHeatmapFor] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [editHabit, setEditHabit] = useState<Habit | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const detailHabit = detailId ? habits.find(h => h.id === detailId) ?? null : null;

  return (
    <View style={{ flex: 1 }}>
      <MiniAppShell title={tt('Habits')} headerRight={<HeaderAddButton onPress={() => setShowAdd(true)} label={tt('Add habit')} />}>
      {/* One card for today. There was also a strip of "0 Best / 0 Proof" above
          it (unlabelled, and "Proof" meant nothing), and the card led with a
          big "0%" that repeated "0 of 1 due today" (2026-11-27). */}
      {/* Progress */}
      {dueToday.length > 0 && (
        <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 20 }} style={{ marginBottom: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: fontSizes.heading, fontWeight: '900' }}>{doneToday} {tt('of')} {dueToday.length}</Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{tt('done today')}</Text>
            </View>
            {bestStreak > 0 ? (
              <View style={{ alignItems: 'flex-end' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Fire color={colors.warning} size={ICON_SIZE.sm} weight="fill" />
                  <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '800' }}>{bestStreak}</Text>
                </View>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{tt('best streak')}</Text>
              </View>
            ) : null}
          </View>
          <View style={{ height: 8, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)', borderRadius: 4, overflow: 'hidden' }}>
            <View style={{ height: '100%', width: `${pct}%`, backgroundColor: colors.accent, borderRadius: 4 }} />
          </View>
        </GlassPanel>
      )}

      {active.length === 0 && archived.length === 0 && (
        <MiniEmptyState
          accent={colors.accent}
          icon={<Fire color={colors.textMuted} size={48} weight="duotone" />}
          title={tt('No habits yet')}
          subtitle={tt('Start with one small behavior you can repeat and prove.')}
          actionLabel={tt('Add your first habit')}
          onAction={() => setShowAdd(true)}
        />
      )}

      {[{title: 'Morning', data: habitsMorning}, {title: 'Afternoon', data: habitsAfternoon}, {title: 'Evening', data: habitsEvening}, {title: 'Any time', data: habitsAny}].map(({title, data}) => {
        if (data.length === 0) return null;
        return (
          <View key={title}>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, fontWeight: '800', marginTop: 16, marginBottom: 8, marginLeft: 4 }}>{tt(title)}</Text>
            {data.map((habit, i) => {
        const done = habit.completedDates.includes(today);
        const streak = getHabitStreak(habit);
        const todayEntry = checkInFor(habit, today);
        const restDay = !isScheduledOn(habit, today);
        const target = habit.dailyTarget ?? 1;
        const count = dayCountFor(habit, today);
        return (
          <Animated.View key={habit.id} entering={FadeInDown.delay(Math.min(i, 6) * 50).duration(220)} style={{ marginBottom: 12, opacity: restDay ? 0.55 : 1 }}>
            <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 18 }} style={{ borderColor: done ? habit.color + '55' : colors.glassBorder }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Pressable onPress={() => setHeatmapFor(heatmapFor === habit.id ? null : habit.id)}>
                  <View style={{ width: 52, height: 52, borderRadius: radius.card, backgroundColor: habit.color + '18', borderWidth: 1, borderColor: habit.color + '33', alignItems: 'center', justifyContent: 'center', marginRight: 14 }}>
                    <HabitMarkerIcon marker={habit.marker} color={habit.color} size={24} />
                  </View>
                </Pressable>
                <Pressable onPress={() => setDetailId(habit.id)} style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '800' }} numberOfLines={1}>{habit.name}</Text>
                    {habit.reminder ? <Bell color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" /> : null}
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
                    <Fire color={streak > 0 ? colors.warning : colors.textMuted} size={ICON_SIZE.xs} weight={streak > 0 ? 'fill' : 'regular'} />
                    <Text style={{ color: streak > 0 ? colors.warning : colors.textMuted, fontSize: fontSizes.meta, fontWeight: '600' }}>{streak} {isWeeklyGoalHabit(habit) ? tt('week streak') : tt('day streak')}</Text>
                    {restDay ? (
                      <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '600' }}>· {tt('rest day')}</Text>
                    ) : habit.weeklyGoal ? (
                      <Text style={{ color: thisWeekCount(habit.completedDates) >= habit.weeklyGoal ? colors.success : colors.textMuted, fontSize: fontSizes.meta, fontWeight: '600' }}>
                        · {Math.min(thisWeekCount(habit.completedDates), habit.weeklyGoal)}/{habit.weeklyGoal} wk
                      </Text>
                    ) : null}
                    {done && todayEntry?.at ? (
                      <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>· {formatCheckInTime(todayEntry.at)}</Text>
                    ) : null}
                  </View>
                </Pressable>
                <AnimatedPressable onPress={() => bumpHabit(habit.id)} disabled={restDay} scaleValue={0.85} haptic="medium" style={{ marginLeft: 8 }}>
                  {target > 1 ? (
                    <View style={{
                      minWidth: 44, height: 36, borderRadius: radius.card, paddingHorizontal: 10,
                      alignItems: 'center', justifyContent: 'center',
                      backgroundColor: done ? habit.color : habit.color + '14',
                      borderWidth: done ? 0 : 1.5,
                      borderColor: count > 0 ? habit.color + '88' : colors.glassBorder,
                    }}>
                      <Text style={{ color: done ? colors.bgPure : habit.color, fontSize: fontSizes.small, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
                        {count}/{target}
                      </Text>
                    </View>
                  ) : done ? (
                    <CheckCircle color={habit.color} size={36} weight="fill" />
                  ) : (
                    <CircleDashed color={colors.glassBorder} size={36} weight="bold" />
                  )}
                </AnimatedPressable>
              </View>
              <WeekRow habit={habit} colors={colors} onDayPress={date => tapDay(habit.id, date)} />
              {heatmapFor === habit.id && <Heatmap habit={habit} colors={colors} />}
              {done && (
                <Pressable onPress={() => setProof({ habitId: habit.id, date: today })}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, paddingVertical: 9, borderRadius: radius.md, justifyContent: 'center', backgroundColor: habit.color + '12', borderWidth: StyleSheet.hairlineWidth, borderColor: habit.color + '33' }}>
                    <NotePencil color={habit.color} size={ICON_SIZE.xs} weight="fill" />
                    <Text style={{ color: habit.color, fontSize: 12.5, fontWeight: '700' }}>
                      {todayEntry?.note || todayEntry?.photoUri ? tt('View note & proof') : tt('Add note or photo proof')}
                    </Text>
                  </View>
                </Pressable>
              )}
            </GlassPanel>
          </Animated.View>
        );
      })}
          </View>
        );
      })}

      {/* Archived */}
      {archived.length > 0 && (
        <View style={{ marginTop: 8 }}>
          <Pressable onPress={() => setShowArchived(v => !v)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
              <Text style={[font.eyebrow, { color: colors.textMuted, flex: 1 }]}>
                {tt('Archived')} · {archived.length}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{showArchived ? tt('Hide') : tt('Show')}</Text>
            </View>
          </Pressable>
          {showArchived && archived.map(habit => (
            <Pressable key={habit.id} onPress={() => setDetailId(habit.id)}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
                <View style={{ width: 34, height: 34, borderRadius: radius.md, backgroundColor: habit.color + '14', alignItems: 'center', justifyContent: 'center' }}>
                  <HabitMarkerIcon marker={habit.marker} color={habit.color} size={17} />
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 14.5, fontWeight: '600', flex: 1 }} numberOfLines={1}>{habit.name}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>{habit.completedDates.length} {tt('total')}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      {/* Echo actions sit after the content, and only once there is something to
          share: at 0 of 1 with no streak it offered to post "0 habits done". */}
      {(doneToday > 0 || bestStreak > 0) && <EdgeFeaturePanel
        appName="Habits"
        accent={colors.accent}
        headline={tt('Make consistency social')}
        caption={tt('Share streaks, compare progress, and turn proof-backed habits into public updates.')}
        metrics={[
          { label: tt('Today'), value: `${doneToday}/${dueToday.length}` },
          { label: tt('Best streak'), value: `${bestStreak}` },
          { label: tt('Proofs'), value: `${proofCount}` },
        ]}
        prompt="Review my habit streaks and help me choose the smallest realistic next action for today."
        shareText={`Habit progress: ${doneToday}/${dueToday.length} habits done today, best streak ${bestStreak} days, ${proofCount} proof notes/photos saved.`}
        publishTitle="Habit progress"
        publishBody={`Today I completed ${doneToday} of ${dueToday.length} scheduled habits. My best active streak is ${bestStreak} days, with ${proofCount} proof-backed check-ins.`}
      />}

      {detailHabit && !editHabit && (
        <HabitDetail
          habit={detailHabit}
          onEdit={() => setEditHabit(detailHabit)}
          onToggleArchive={() => toggleArchive(detailHabit.id)}
          onDelete={() => deleteHabit(detailHabit.id)}
          onDayPress={date => tapDay(detailHabit.id, date)}
          onClose={() => setDetailId(null)}
        />
      )}
      {proof && (() => {
        const habit = habits.find(h => h.id === proof.habitId);
        if (!habit) return null;
        return <ProofModal habit={habit} date={proof.date} onSaved={onProofSaved} onClose={() => setProof(null)} onMarkNotDone={() => markNotDone(habit.id, proof.date)} />;
      })()}
    </MiniAppShell>

    {showAdd && <AddHabitModal onSave={saveHabit} onClose={() => setShowAdd(false)} />}
    {editHabit && <AddHabitModal initial={editHabit} onSave={saveHabit} onClose={() => setEditHabit(null)} />}

    </View>
  );
}
