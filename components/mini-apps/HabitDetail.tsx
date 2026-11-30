import React, { useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Archive, CaretLeft, CaretRight, PencilSimple, Trash, X, Clock } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { AnimatedPressable } from '../ui/AnimatedPressable';
import {
  Habit, bestHabitStreak, completionRate, formatCheckInTime,
  getHabitStreak, isScheduledOn, isWeeklyGoalHabit, todayStr,
} from '../../lib/mini-apps/habits';
import { ttx } from '../../lib/i18n/i18n';
import { HabitMarkerIcon } from './HabitMarkerIcon';
import { confirmAction } from '../../lib/ui/confirm';
import { ConfirmHost } from '../common/ConfirmSheet';

function monthDays(year: number, month: number): (string | null)[] {
  const first = new Date(year, month, 1);
  const cells: (string | null)[] = Array.from({ length: first.getDay() }, () => null);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return cells;
}

/**
 * Per-habit story: streak stats, a month calendar of completions, and the
 * check-in log (times, notes, photo proof). Edit / archive / delete live here
 * so the main list stays quiet.
 */
export function HabitDetail({ habit, onEdit, onToggleArchive, onDelete, onDayPress, onClose }: {
  habit: Habit;
  onEdit: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
  onDayPress: (date: string) => void;
  onClose: () => void;
}) {
  const { colors, radius, font } = useTheme();
  const insets = useSafeAreaInsets();
  const now = new Date();
  const [view, setView] = useState({ year: now.getFullYear(), month: now.getMonth() });

  const today = todayStr();
  const done = new Set(habit.completedDates);
  const cells = monthDays(view.year, view.month);
  const monthLabel = new Date(view.year, view.month, 1).toLocaleDateString([], { month: 'long', year: 'numeric' });
  const atCurrentMonth = view.year === now.getFullYear() && view.month === now.getMonth();

  const stats = [
    { label: 'STREAK', value: `${getHabitStreak(habit)}${isWeeklyGoalHabit(habit) ? 'w' : 'd'}` },
    { label: 'BEST', value: `${bestHabitStreak(habit)}${isWeeklyGoalHabit(habit) ? 'w' : 'd'}` },
    { label: '30 DAYS', value: `${completionRate(habit, 30)}%` },
    { label: 'TOTAL', value: String(habit.completedDates.length) },
  ];

  const recentLog = [...(habit.log ?? [])]
    .filter(entry => entry.note || entry.photoUri)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 12);

  const confirmDelete = () => {
    void confirmAction({
      title: 'Delete habit?',
      message: 'Its whole history goes with it.',
      confirmLabel: 'Delete',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      onDelete();
    });
  };

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {/* "Delete habit?" is asked from in here; from the root it never showed on iOS. */}
        <ConfirmHost inModal />
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: insets.top + 8, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
          <View style={{ width: 42, height: 42, borderRadius: radius.lg, backgroundColor: habit.color + '18', borderWidth: 1, borderColor: habit.color + '33', alignItems: 'center', justifyContent: 'center' }}>
            <HabitMarkerIcon marker={habit.marker} color={habit.color} size={20} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontSize: 19, ...font.displayBlack }} numberOfLines={1}>{habit.name}</Text>
            <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 1 }}>
              {habit.dailyTarget && habit.dailyTarget > 1 ? `${habit.dailyTarget}× a day` : 'Daily check'}
              {habit.scheduledDays?.length && habit.scheduledDays.length < 7
                ? ` · ${habit.scheduledDays.length} days a week`
                : ''}
              {habit.archived ? ' · Archived' : ''}
            </Text>
          </View>
          <AnimatedPressable onPress={onEdit} scaleValue={0.9} haptic="light" style={{ padding: 6 }} accessibilityLabel={ttx("Edit habit")}>
            <PencilSimple color={colors.textSecondary} size={ICON_SIZE.md} />
          </AnimatedPressable>
          <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light" style={{ padding: 6 }}>
            <X color={colors.textMuted} size={21} />
          </AnimatedPressable>
        </View>

        <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: insets.bottom + 32, gap: 20 }}>
          {/* Stats */}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {stats.map(s => (
              <View key={s.label} style={{ flex: 1, backgroundColor: habit.color + '12', borderRadius: radius.lg, padding: 11, borderWidth: 1, borderColor: habit.color + '26' }}>
                <Text style={{ color: habit.color, fontSize: 9.5, fontWeight: '700', letterSpacing: 0.7 }}>{s.label}</Text>
                <Text style={{ color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 2 }}>{s.value}</Text>
              </View>
            ))}
          </View>

          {/* Month calendar */}
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
              <AnimatedPressable
                onPress={() => setView(v => (v.month === 0 ? { year: v.year - 1, month: 11 } : { ...v, month: v.month - 1 }))}
                scaleValue={0.85} haptic="light" style={{ padding: 6 }}
              >
                <CaretLeft color={colors.text} size={ICON_SIZE.sm} weight="bold" />
              </AnimatedPressable>
              <Text style={{ flex: 1, textAlign: 'center', color: colors.text, fontSize: 15, ...font.displayBlack }}>
                {monthLabel}
              </Text>
              <AnimatedPressable
                onPress={() => setView(v => (v.month === 11 ? { year: v.year + 1, month: 0 } : { ...v, month: v.month + 1 }))}
                scaleValue={0.85} haptic="light"
                style={{ padding: 6, opacity: atCurrentMonth ? 0.25 : 1 }}
                disabled={atCurrentMonth}
              >
                <CaretRight color={colors.text} size={ICON_SIZE.sm} weight="bold" />
              </AnimatedPressable>
            </View>

            <View style={{ flexDirection: 'row', marginBottom: 6 }}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                <Text key={i} style={{ flex: 1, textAlign: 'center', color: colors.textMuted, fontSize: 10, fontWeight: '700' }}>{d}</Text>
              ))}
            </View>
            {/* One row per week, seven equal cells each. A wrapping row of 14.28%-wide cells wrapped after six on
                iOS (the widths add up to 100.0000%), so every date sat under the wrong weekday and Saturday was empty. */}
            {Array.from({ length: Math.ceil(cells.length / 7) }, (_, w) => cells.slice(w * 7, w * 7 + 7)).map((week, w) => (
              <View key={`week-${w}`} style={{ flexDirection: 'row' }}>
                {Array.from({ length: 7 }, (_, i) => week[i] ?? null).map((date, i) => {
                  if (!date) return <View key={`x-${w}-${i}`} style={{ flex: 1, aspectRatio: 1.15 }} />;
                  const isDone = done.has(date);
                  const scheduled = isScheduledOn(habit, date);
                  const future = date > today;
                  const isToday = date === today;
                  return (
                    <Pressable
                      key={date}
                      onPress={!future ? () => onDayPress(date) : undefined}
                      style={{ flex: 1, aspectRatio: 1.15, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <View style={{
                        width: 32, height: 32, borderRadius: radius.md,
                        alignItems: 'center', justifyContent: 'center',
                        backgroundColor: isDone ? habit.color : 'transparent',
                        borderWidth: isToday ? 1.5 : 0,
                        borderColor: habit.color + '88',
                        opacity: !scheduled || future ? 0.28 : 1,
                      }}>
                        <Text style={{
                          color: isDone ? colors.bgPure : colors.textSecondary,
                          fontSize: 12.5,
                          fontWeight: isDone || isToday ? '700' : '400',
                        }}>
                          {Number(date.slice(-2))}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>

          {/* Check-in log */}
          {recentLog.length > 0 && (
            <View>
              <Text style={{ color: colors.textMuted, fontSize: 12, ...font.bodySemibold, letterSpacing: 1.4, textTransform: 'uppercase', marginBottom: 8 }}>
                {ttx("Notes & proof")}
              </Text>
              {recentLog.map(entry => (
                <Pressable key={entry.date} onPress={() => onDayPress(entry.date)}>
                  <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
                    {entry.photoUri ? (
                      <Image source={{ uri: entry.photoUri }} style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.surface }} />
                    ) : (
                      <View style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: habit.color + '14', alignItems: 'center', justifyContent: 'center' }}>
                        <Clock color={habit.color} size={ICON_SIZE.sm} weight="fill" />
                      </View>
                    )}
                    <View style={{ flex: 1, justifyContent: 'center' }}>
                      <Text style={{ color: colors.text, fontSize: 13.5, fontWeight: '600' }}>
                        {new Date(entry.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                        <Text style={{ color: colors.textMuted, fontWeight: '400' }}>  {formatCheckInTime(entry.at)}</Text>
                      </Text>
                      {entry.note ? (
                        <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 2 }} numberOfLines={2}>{entry.note}</Text>
                      ) : null}
                    </View>
                  </View>
                </Pressable>
              ))}
            </View>
          )}

          {/* Actions */}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
            <AnimatedPressable
              onPress={onToggleArchive}
              scaleValue={0.96} haptic="light"
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, paddingVertical: 13 }}
            >
              <Archive color={colors.textSecondary} size={ICON_SIZE.sm} />
              <Text style={{ color: colors.textSecondary, fontWeight: '700', fontSize: 14 }}>
                {habit.archived ? 'Unarchive' : 'Archive'}
              </Text>
            </AnimatedPressable>
            <AnimatedPressable
              onPress={confirmDelete}
              scaleValue={0.96} haptic="light"
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: radius.lg, borderWidth: 1, borderColor: `${colors.danger}55`, paddingVertical: 13 }}
            >
              <Trash color={colors.danger} size={ICON_SIZE.sm} />
              <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 14 }}>{ttx("Delete")}</Text>
            </AnimatedPressable>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
