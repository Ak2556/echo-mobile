import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { Check, SkipForward, Trophy, X } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { tap } from '../../lib/ui/haptics';
import { AnimatedPressable } from '../ui/AnimatedPressable';
import { ExerciseDemo } from './ExerciseDemo';
import { EXERCISES, EXERCISE_CATALOG } from '../../lib/mini-apps/exerciseLibrary';
import {
  Routine, SetEntry, Workout, WorkoutExercise,
  bestLiftFor, describeSets, detectPRs, exerciseFromSets, formatDuration, isTimedSet, lastLiftFor, workoutDurationSec, workoutVolume,
} from '../../lib/mini-apps/fitness';
import { ttx } from '../../lib/i18n/i18n';
import { confirmAction } from '../../lib/ui/confirm';
import { ConfirmHost } from '../common/ConfirmSheet';
import { parseAmount } from '../../lib/mini-apps/amount';

interface ExerciseState {
  weight: string;
  reps: string;
  /** Sets finished so far, each with the weight and reps it was done at. */
  log: SetEntry[];
  /** Planned sets; "Add set" raises it so a workout is not capped at what was planned. */
  planned: number;
  /** A timed exercise: seconds already on the clock while paused. */
  timerBase: number;
  /** A timed exercise: when the clock was last started, or null while it is paused or not started. */
  timerStartedAt: number | null;
}

function fmtClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Guided follow-along mode for a routine: one exercise at a time, tap off
 * sets, rest countdown between sets (with a local notification so a
 * backgrounded phone still buzzes), weights prefilled from your last session,
 * and a PR check when you finish.
 */
export function WorkoutSession({ routine, history, onFinish, onClose }: {
  routine: Routine;
  history: Workout[];
  onFinish: (workout: Workout, prs: { name: string; weight: number; reps: number }[]) => void;
  onClose: () => void;
}) {
  const { colors, radius, font } = useTheme();
  const TEAL = colors.accent;
  const insets = useSafeAreaInsets();

  const [exIndex, setExIndex] = useState(0);
  const [states, setStates] = useState<ExerciseState[]>(() =>
    routine.exercises.map(e => {
      const last = lastLiftFor(history, e.name);
      return {
        weight: String(last?.weight ?? e.weight ?? 0),
        reps: String(last?.reps ?? e.reps ?? 10),
        log: [],
        planned: Math.max(1, e.sets),
        timerBase: 0,
        timerStartedAt: null,
      };
    }),
  );
  const [restLeft, setRestLeft] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [summary, setSummary] = useState<{ workout: Workout; prs: { name: string; weight: number; reps: number }[] } | null>(null);

  const restTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const restNotifRef = useRef<string | null>(null);
  const startedAt = useRef(Date.now());

  // Session clock
  useEffect(() => {
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  // Cleanup rest timer + pending notification on unmount
  useEffect(() => () => {
    if (restTimerRef.current) clearInterval(restTimerRef.current);
    if (restNotifRef.current) void Notifications.cancelScheduledNotificationAsync(restNotifRef.current).catch(() => {});
  }, []);

  const exercise = routine.exercises[exIndex];
  const state = states[exIndex];
  const catalogEntry = EXERCISE_CATALOG.find(c => c.name.toLowerCase() === exercise.name.toLowerCase());
  const demo = catalogEntry?.demoId ? EXERCISES.find(e => e.id === catalogEntry.demoId) : undefined;
  const last = useMemo(() => lastLiftFor(history, exercise.name), [history, exercise.name]);
  const best = useMemo(() => bestLiftFor(history, exercise.name), [history, exercise.name]);

  const isLastExercise = exIndex === routine.exercises.length - 1;
  const setsDone = state.log.length;
  const allSetsDone = setsDone >= state.planned;
  // A timed exercise runs a clock instead of asking for weight and reps. The session re-renders every second,
  // so the clock is read from timestamps and a backgrounded phone does not lose time.
  const timed = exercise.timed === true;
  const timerRunning = state.timerStartedAt !== null;
  const timerSec = state.timerBase + (state.timerStartedAt !== null ? Math.floor((Date.now() - state.timerStartedAt) / 1000) : 0);
  const targetSec = timed ? Math.max(0, exercise.setLog?.[0]?.durationSec ?? 0) : 0;

  const stopRest = () => {
    if (restTimerRef.current) { clearInterval(restTimerRef.current); restTimerRef.current = null; }
    if (restNotifRef.current) { void Notifications.cancelScheduledNotificationAsync(restNotifRef.current).catch(() => {}); restNotifRef.current = null; }
    setRestLeft(null);
  };

  const startRest = (seconds = routine.restSec) => {
    stopRest();
    if (seconds <= 0) return;
    setRestLeft(seconds);
    restTimerRef.current = setInterval(() => {
      setRestLeft(prev => {
        if (prev === null || prev <= 1) {
          stopRest();
          tap('success');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    // Backgrounded rest still ends loudly.
    void Notifications.scheduleNotificationAsync({
      content: { title: 'Rest over', body: `Back to ${exercise.name}.`, sound: true, data: { kind: 'workout_rest' } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds },
    }).then(id => { restNotifRef.current = id; }).catch(() => {});
  };

  const completeSet = () => {
    if (allSetsDone) return;
    // A timed set is what the clock shows, or the planned time when the clock was never started.
    const seconds = timed ? (timerSec > 0 ? timerSec : targetSec) : 0;
    if (timed && seconds <= 0) { tap('light'); return; }
    tap('medium');
    // The weight and reps in the fields are this set's: change them between sets and each is kept as done.
    const entry: SetEntry = timed
      ? { reps: 0, weight: 0, durationSec: seconds }
      : {
        reps: Math.max(1, Math.round(parseAmount(state.reps) || exercise.reps)),
        weight: Math.max(0, parseAmount(state.weight)),
      };
    const nextDone = setsDone + 1;
    setStates(prev => prev.map((s, i) => (i === exIndex ? { ...s, log: [...s.log, entry], ...(timed ? { timerBase: 0, timerStartedAt: null } : {}) } : s)));
    const lastSetOfLastExercise = isLastExercise && nextDone >= state.planned;
    if (!lastSetOfLastExercise) startRest();
  };

  const undoSet = () => {
    if (setsDone === 0) return;
    stopRest();
    const gone = state.log[setsDone - 1];
    setState(isTimedSet(gone)
      ? { log: state.log.slice(0, -1), timerBase: gone.durationSec ?? 0, timerStartedAt: null }
      : { log: state.log.slice(0, -1), weight: String(gone.weight), reps: String(gone.reps) });
  };

  const addSet = () => setState({ planned: state.planned + 1 });

  /** Start, pause or resume the clock of a timed exercise. */
  const toggleTimer = () => {
    tap('light');
    setState(state.timerStartedAt === null
      ? { timerStartedAt: Date.now() }
      : { timerBase: timerSec, timerStartedAt: null });
  };
  const resetTimer = () => setState({ timerBase: 0, timerStartedAt: null });

  /** Rest shorter or longer than planned: the countdown and the "rest over" alert both move. */
  const adjustRest = (delta: number) => {
    if (restLeft === null) return;
    startRest(Math.max(5, restLeft + delta));
  };

  const setState = (patch: Partial<ExerciseState>) =>
    setStates(prev => prev.map((s, i) => (i === exIndex ? { ...s, ...patch } : s)));

  const nextExercise = () => {
    stopRest();
    if (!isLastExercise) setExIndex(i => i + 1);
  };

  const finish = () => {
    stopRest();
    const exercises: WorkoutExercise[] = routine.exercises
      .map((e, i) => exerciseFromSets(e.name, states[i].log))
      .filter(e => e.sets > 0);
    if (exercises.length === 0) {
      Alert.alert('Nothing logged', 'Complete at least one set, or close without saving.');
      return;
    }
    const workout: Workout = {
      id: Date.now().toString(),
      title: routine.title,
      exercises,
      date: new Date().toISOString(),
    };
    const prs = detectPRs(history, workout);
    if (prs.length) tap('success');
    setSummary({ workout, prs });
  };

  const confirmClose = () => {
    const anyDone = states.some(s => s.log.length > 0);
    if (!anyDone) { onClose(); return; }
    void confirmAction({
      title: 'Leave workout?',
      message: 'Progress from this session will be lost.',
      confirmLabel: 'Leave',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      onClose();
    });
  };

  // ── Completion summary ──────────────────────────────────────────────────
  if (summary) {
    const vol = Math.round(workoutVolume(summary.workout));
    const activeSec = workoutDurationSec(summary.workout);
    const totalSets = summary.workout.exercises.reduce((s, e) => s + e.sets, 0);
    return (
      <Modal animationType="fade" onRequestClose={() => onFinish(summary.workout, summary.prs)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
          <ScrollView contentContainerStyle={{ padding: 28, paddingTop: 48, gap: 18 }}>
            <Text style={{ color: colors.text, fontSize: 34, ...font.displayBlack, letterSpacing: -1 }}>
              {ttx("Done.")}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 16, lineHeight: 23, ...font.quote }}>
              {summary.prs.length
                ? `${summary.prs.length} personal ${summary.prs.length === 1 ? 'record' : 'records'} today.`
                : 'Showing up is the whole game.'}
            </Text>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              {[
                { label: 'TIME', value: fmtClock(elapsed) },
                { label: 'SETS', value: String(totalSets) },
                // Nothing lifted but time on the clock (a run, a plank): show that, not 0 kg.
                vol <= 0 && activeSec > 0
                  ? { label: 'ACTIVE', value: formatDuration(activeSec) }
                  : { label: 'VOLUME', value: `${vol.toLocaleString()} kg` },
              ].map(stat => (
                <View key={stat.label} style={{ flex: 1, backgroundColor: TEAL + '14', borderRadius: radius.lg, padding: 12, borderWidth: 1, borderColor: TEAL + '2A' }}>
                  <Text style={{ color: TEAL, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.8 }}>{stat.label}</Text>
                  <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', marginTop: 3 }}>{stat.value}</Text>
                </View>
              ))}
            </View>

            {summary.prs.map(pr => (
              <View key={pr.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.accentMuted, borderRadius: radius.lg, padding: 14, borderWidth: 1, borderColor: colors.accent + '40' }}>
                <Trophy color={colors.accent} size={ICON_SIZE.md} weight="fill" />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '800' }}>{pr.name}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12.5 }}>{ttx("New best, ")} {pr.weight} {ttx("kg ×")} {pr.reps}</Text>
                </View>
              </View>
            ))}

            <AnimatedPressable
              onPress={() => onFinish(summary.workout, summary.prs)}
              scaleValue={0.96} haptic="medium"
              style={{ backgroundColor: TEAL, borderRadius: radius.card, paddingVertical: 16, alignItems: 'center', marginTop: 8 }}
            >
              <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: 16 }}>{ttx("Save workout")}</Text>
            </AnimatedPressable>
          </ScrollView>
        </View>
      </Modal>
    );
  }

  // ── Live session ────────────────────────────────────────────────────────
  return (
    <Modal animationType="slide" onRequestClose={confirmClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
        {/* "Leave workout?" is asked from in here; from the root it never showed on iOS. */}
        <ConfirmHost inModal />
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontSize: 19, ...font.displayBlack }}>{routine.title}</Text>
            <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 1 }}>
              {ttx("Exercise")} {exIndex + 1} {ttx("of")} {routine.exercises.length}
            </Text>
          </View>
          {/* The running session clock, big enough to read mid-set. */}
          <View accessibilityRole="timer" accessibilityLabel={`Workout time ${fmtClock(elapsed)}`} style={{ backgroundColor: TEAL + '1A', borderRadius: radius.full, paddingHorizontal: 12, paddingVertical: 6, marginRight: 4 }}>
            <Text style={{ color: TEAL, fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{fmtClock(elapsed)}</Text>
          </View>
          <AnimatedPressable onPress={confirmClose} scaleValue={0.9} haptic="light" style={{ padding: 8 }}>
            <X color={colors.textMuted} size={22} />
          </AnimatedPressable>
        </View>

        <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: insets.bottom + 28, gap: 16 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          {/* Current exercise */}
          <View style={{ borderRadius: radius.card, backgroundColor: colors.surface, padding: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: TEAL + '44' }}>
            <Text style={{ color: colors.text, fontSize: 24, ...font.displayBlack, letterSpacing: -0.5 }}>
              {exercise.name}
            </Text>
            {catalogEntry ? (
              <Text style={{ color: colors.textMuted, fontSize: 12.5, marginTop: 3 }}>
                {catalogEntry.muscle} · {catalogEntry.equipment}
              </Text>
            ) : null}

            {demo ? (
              <View style={{ alignItems: 'center', backgroundColor: TEAL + '0E', borderRadius: radius.lg, paddingVertical: 6, marginTop: 12 }}>
                <ExerciseDemo exercise={demo} color={TEAL} muted={colors.textMuted} size={120} />
              </View>
            ) : null}

            {(last || best) && (
              <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 12 }}>
                {last ? (last.timed ? `Last time ${describeSets(last)}` : `Last time ${last.sets}×${last.reps}${last.weight > 0 ? ` @ ${last.weight} kg` : ''}`) : ''}
                {last && best ? '  ·  ' : ''}
                {best ? `Best ${best.weight} kg × ${best.reps}` : ''}
              </Text>
            )}

            {/* A timed exercise: a clock, not weight and reps */}
            {timed && (
              <View style={{ alignItems: 'center', gap: 8, marginTop: 14 }}>
                <Text style={{ color: colors.textMuted, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.8 }}>{ttx("TIME")}</Text>
                <Text accessibilityLabel={formatDuration(timerSec)} style={{ color: colors.text, fontSize: 52, ...font.displayBlack, fontVariant: ['tabular-nums'] }}>
                  {fmtClock(timerSec)}
                </Text>
                {targetSec > 0 && (
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{ttx("Target")} {fmtClock(targetSec)}</Text>
                )}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 26 }}>
                  <Pressable onPress={toggleTimer} hitSlop={8} accessibilityRole="button" accessibilityLabel={timerRunning ? ttx("Pause") : timerSec > 0 ? ttx("Resume") : ttx("Start timer")}>
                    <Text style={{ color: TEAL, fontSize: 16, fontWeight: '800' }}>
                      {timerRunning ? ttx("Pause") : timerSec > 0 ? ttx("Resume") : ttx("Start timer")}
                    </Text>
                  </Pressable>
                  {timerSec > 0 && (
                    <Pressable onPress={resetTimer} hitSlop={8} accessibilityRole="button" accessibilityLabel={ttx("Reset")}>
                      <Text style={{ color: colors.textMuted, fontSize: 16, fontWeight: '700' }}>{ttx("Reset")}</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}

            {/* Weight / reps */}
            {!timed && <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              {([['WEIGHT (KG)', 'weight'], ['REPS', 'reps']] as const).map(([label, key]) => (
                <View key={key} style={{ flex: 1 }}>
                  <Text style={{ color: colors.textMuted, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 }}>{label}</Text>
                  <TextInput
                    value={state[key]}
                    onChangeText={v => setState({ [key]: v } as Partial<ExerciseState>)}
                    keyboardType="decimal-pad"
                    style={{
                      color: colors.text, fontSize: 22, fontWeight: '800', textAlign: 'center',
                      backgroundColor: colors.inputBg,
                      borderRadius: radius.lg, paddingVertical: 12,
                      borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
                    }}
                  />
                </View>
              ))}
            </View>}

            {/* Sets: each finished one with the weight and reps it was done at */}
            {state.log.length > 0 && (
              <View style={{ marginTop: 16 }}>
                {state.log.map((entry, i) => (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: colors.glassBorder }}>
                    <View style={{ width: 26, height: 26, borderRadius: radius.full, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' }}>
                      <Check color={colors.bgPure} size={ICON_SIZE.xs} weight="bold" />
                    </View>
                    <Text style={{ color: colors.textMuted, fontSize: 13, fontWeight: '700', width: 46 }}>{ttx("Set")} {i + 1}</Text>
                    <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700', flex: 1, fontVariant: ['tabular-nums'] }}>
                      {isTimedSet(entry)
                        ? formatDuration(entry.durationSec ?? 0)
                        : entry.weight > 0 ? `${entry.weight} kg × ${entry.reps}` : `${entry.reps} ${ttx("reps")}`}
                    </Text>
                  </View>
                ))}
              </View>
            )}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, justifyContent: 'center', alignItems: 'center' }}>
              {Array.from({ length: state.planned }).map((_, i) => {
                const done = i < setsDone;
                return (
                  <View key={i} style={{
                    width: 12, height: 12, borderRadius: radius.full,
                    backgroundColor: done ? TEAL : 'transparent',
                    borderWidth: 2, borderColor: done || i === setsDone ? TEAL : colors.glassBorder,
                  }} />
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 22, marginTop: 10 }}>
              <Pressable onPress={addSet} hitSlop={8} accessibilityRole="button" accessibilityLabel={ttx(timed ? "Add interval" : "Add set")}>
                <Text style={{ color: TEAL, fontSize: 13, fontWeight: '700' }}>+ {ttx(timed ? "Add interval" : "Add set")}</Text>
              </Pressable>
              {setsDone > 0 && (
                <Pressable onPress={undoSet} hitSlop={8} accessibilityRole="button" accessibilityLabel={ttx("Undo last set")}>
                  <Text style={{ color: colors.textMuted, fontSize: 13, fontWeight: '700' }}>{ttx("Undo last set")}</Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* Rest countdown */}
          {restLeft !== null ? (
            <View style={{ borderRadius: radius.card, backgroundColor: TEAL + '14', borderWidth: 1, borderColor: TEAL + '33', padding: 18, alignItems: 'center', gap: 6 }}>
              <Text style={{ color: TEAL, fontSize: 11, fontWeight: '700', letterSpacing: 1.2 }}>{ttx("REST")}</Text>
              <Text style={{ color: colors.text, fontSize: 44, ...font.displayBlack, fontVariant: ['tabular-nums'] }}>
                {fmtClock(restLeft)}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22 }}>
                <Pressable onPress={() => adjustRest(-15)} hitSlop={8} accessibilityRole="button" accessibilityLabel={ttx("15 seconds shorter")}>
                  <Text style={{ color: colors.textSecondary, fontSize: 15, fontWeight: '800' }}>−15s</Text>
                </Pressable>
                <Pressable onPress={stopRest} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4 }}>
                  <SkipForward color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" />
                  <Text style={{ color: colors.textMuted, fontSize: 13, fontWeight: '700' }}>{ttx("Skip rest")}</Text>
                </Pressable>
                <Pressable onPress={() => adjustRest(15)} hitSlop={8} accessibilityRole="button" accessibilityLabel={ttx("15 seconds longer")}>
                  <Text style={{ color: colors.textSecondary, fontSize: 15, fontWeight: '800' }}>+15s</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <AnimatedPressable
              onPress={allSetsDone ? (isLastExercise ? finish : nextExercise) : completeSet}
              scaleValue={0.96} haptic="medium"
              style={{ backgroundColor: TEAL, borderRadius: radius.card, paddingVertical: 18, alignItems: 'center' }}
            >
              <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: 17 }}>
                {allSetsDone
                  ? (isLastExercise ? 'Finish workout' : 'Next exercise')
                  : timed ? `Complete interval ${setsDone + 1}` : `Complete set ${setsDone + 1}`}
              </Text>
            </AnimatedPressable>
          )}

          {/* Skip ahead / next up */}
          {!isLastExercise && (
            <Pressable onPress={nextExercise} hitSlop={6}>
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
                <Text style={{ color: colors.textMuted, fontSize: 12, ...font.bodySemibold, letterSpacing: 1.2, textTransform: 'uppercase', flex: 1 }}>
                  {ttx("Next up")}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 13.5 }}>
                  {routine.exercises[exIndex + 1].name} →
                </Text>
              </View>
            </Pressable>
          )}
          {isLastExercise && !allSetsDone && (
            <Pressable onPress={finish} hitSlop={6}>
              <Text style={{ color: colors.textMuted, fontSize: 13, textAlign: 'center', paddingVertical: 6 }}>
                {ttx("Finish early")}
              </Text>
            </Pressable>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}
