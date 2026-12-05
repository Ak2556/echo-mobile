import AsyncStorage from '@react-native-async-storage/async-storage';
import { ensureHealthConsent, hasHealthConsent } from '../privacy/healthConsent';
import { pullMiniAppIfNewer, pushMiniApp } from './miniAppSync';
import { pushFitnessStructured } from './fitnessRemote';
import { celebrateFitnessMilestones } from '../retention/milestones';
import { localDayKey, localDayKeyOfIso, shiftDayKey } from '../core/localDate';

export const FITNESS_KEY = 'mini:fitness';

export type MealKind = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface Meal {
  id: string;
  name: string;
  kind: MealKind;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** optional extra detail */
  fiber?: number;
  sugar?: number;
  sodium?: number;
  note?: string;
  date: string;
}

export interface SetEntry {
  reps: number;
  /** kg; 0 = bodyweight */
  weight: number;
  /** A timed set (a run, a plank): seconds on the clock. Such a set has `reps` 0 and `weight` 0. */
  durationSec?: number;
  /** A timed set: kilometres covered, when the person entered it. */
  distanceKm?: number;
}

export interface WorkoutExercise {
  name: string;
  sets: number;
  /** With `setLog`: the reps of the top set. */
  reps: number;
  /** kg; 0 = bodyweight. With `setLog`: the weight of the top set. */
  weight: number;
  /**
   * Every set as it was done, so 60 kg x 10, 70 kg x 8, 80 kg x 5 is kept as that and not flattened to
   * one weight. Absent on older entries and on routine templates: those mean `sets` identical sets.
   */
  setLog?: SetEntry[];
  /** Done against a clock, so `setLog` holds durations and `reps` and `weight` are 0. Absent on strength work. */
  timed?: boolean;
}

export interface Workout {
  id: string;
  title: string;
  exercises: WorkoutExercise[];
  date: string;
}

export interface WeightEntry {
  id: string;
  kg: number;
  date: string;
}

export interface WaterEntry {
  id: string;
  ml: number;
  date: string;
}

/** Body measurements in cm; every field optional so partial logs are fine. */
export interface MeasurementEntry {
  id: string;
  date: string;
  chest?: number;
  waist?: number;
  hips?: number;
  arm?: number;
  thigh?: number;
}

export const MEASUREMENT_FIELDS: { key: keyof Omit<MeasurementEntry, 'id' | 'date'>; label: string }[] = [
  { key: 'chest', label: 'Chest' },
  { key: 'waist', label: 'Waist' },
  { key: 'hips', label: 'Hips' },
  { key: 'arm', label: 'Arm' },
  { key: 'thigh', label: 'Thigh' },
];

export interface FitnessGoals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** daily water goal in ml */
  waterMl: number;
  /** training sessions per week */
  workoutsPerWeek: number;
}

export type Sex = 'male' | 'female';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'athlete';
export type GoalType = 'lose' | 'maintain' | 'gain';
export type WeightUnit = 'kg' | 'lb';
export type HeightUnit = 'cm' | 'ft';
export type WaterUnit = 'ml' | 'oz';

/** Body profile, goal, units and reminder prefs — everything that shapes the
 *  daily targets and how they're displayed. */
export interface FitnessSettings {
  sex: Sex;
  age: number;
  heightCm: number;
  activity: ActivityLevel;
  goalType: GoalType;
  targetWeightKg: number | null;
  /** derive the calorie + macro goals from the profile instead of manual entry */
  autoCalories: boolean;
  units: { weight: WeightUnit; height: HeightUnit; water: WaterUnit };
  reminders: { meals: boolean; water: boolean; workout: boolean };
}

export const ACTIVITY_LABELS: { id: ActivityLevel; label: string; factor: number; hint: string }[] = [
  { id: 'sedentary', label: 'Sedentary', factor: 1.2, hint: 'Little exercise' },
  { id: 'light', label: 'Light', factor: 1.375, hint: '1–3 days/wk' },
  { id: 'moderate', label: 'Moderate', factor: 1.55, hint: '3–5 days/wk' },
  { id: 'active', label: 'Active', factor: 1.725, hint: '6–7 days/wk' },
  { id: 'athlete', label: 'Athlete', factor: 1.9, hint: 'Twice daily' },
];

export const DEFAULT_SETTINGS: FitnessSettings = {
  sex: 'male',
  age: 28,
  heightCm: 170,
  activity: 'moderate',
  goalType: 'maintain',
  targetWeightKg: null,
  autoCalories: false,
  units: { weight: 'kg', height: 'cm', water: 'ml' },
  reminders: { meals: false, water: false, workout: false },
};

/** Mifflin-St Jeor BMR → TDEE → goal-adjusted calorie & macro targets. */
export function computeTargets(settings: FitnessSettings, weightKg: number): FitnessGoals {
  const kg = weightKg > 0 ? weightKg : (settings.targetWeightKg ?? 70);
  const bmr = 10 * kg + 6.25 * settings.heightCm - 5 * settings.age + (settings.sex === 'male' ? 5 : -161);
  const factor = ACTIVITY_LABELS.find(a => a.id === settings.activity)?.factor ?? 1.55;
  const tdee = bmr * factor;
  const adjust = settings.goalType === 'lose' ? -500 : settings.goalType === 'gain' ? 400 : 0;
  const calories = Math.max(1200, Math.round((tdee + adjust) / 10) * 10);
  const protein = Math.round(kg * (settings.goalType === 'lose' ? 2.2 : 1.8));
  const fat = Math.round((calories * 0.25) / 9);
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4));
  return { calories, protein, carbs, fat, waterMl: Math.max(2000, Math.round(kg * 35 / 100) * 100), workoutsPerWeek: 4 };
}

/** A saved workout template — the thing you actually follow along. */
export interface Routine {
  id: string;
  title: string;
  exercises: WorkoutExercise[];
  /** seconds of rest suggested between sets */
  restSec: number;
}

/** User-added food (same shape as the built-in database entries). */
export interface CustomFood {
  id: string;
  name: string;
  serving: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface FitnessDoc {
  meals: Meal[];
  workouts: Workout[];
  weights: WeightEntry[];
  water: WaterEntry[];
  measurements: MeasurementEntry[];
  routines: Routine[];
  customFoods: CustomFood[];
  /** ids of foods the user has starred for quick access */
  favoriteFoodIds: string[];
  goals: FitnessGoals;
  settings: FitnessSettings;
}

export const MEAL_KINDS: { kind: MealKind; label: string }[] = [
  { kind: 'breakfast', label: 'Breakfast' },
  { kind: 'lunch', label: 'Lunch' },
  { kind: 'dinner', label: 'Dinner' },
  { kind: 'snack', label: 'Snack' },
];

export const DEFAULT_GOALS: FitnessGoals = { calories: 2200, protein: 120, carbs: 250, fat: 70, waterMl: 2500, workoutsPerWeek: 4 };

const EMPTY: FitnessDoc = { meals: [], workouts: [], weights: [], water: [], measurements: [], routines: [], customFoods: [], favoriteFoodIds: [], goals: DEFAULT_GOALS, settings: DEFAULT_SETTINGS };

function goalOr(v: unknown, fallback: number): number {
  return Number(v) > 0 ? Number(v) : fallback;
}

function normalizeDoc(raw: unknown): FitnessDoc {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...EMPTY };
  const doc = raw as Partial<FitnessDoc>;
  return {
    meals: Array.isArray(doc.meals) ? doc.meals : [],
    workouts: Array.isArray(doc.workouts) ? doc.workouts : [],
    weights: Array.isArray(doc.weights) ? doc.weights : [],
    water: Array.isArray(doc.water) ? doc.water : [],
    measurements: Array.isArray(doc.measurements) ? doc.measurements : [],
    routines: Array.isArray(doc.routines) ? doc.routines : [],
    customFoods: Array.isArray(doc.customFoods) ? doc.customFoods : [],
    favoriteFoodIds: Array.isArray(doc.favoriteFoodIds) ? doc.favoriteFoodIds.filter((x): x is string => typeof x === 'string') : [],
    goals: {
      calories: goalOr(doc.goals?.calories, DEFAULT_GOALS.calories),
      protein: goalOr(doc.goals?.protein, DEFAULT_GOALS.protein),
      carbs: goalOr(doc.goals?.carbs, DEFAULT_GOALS.carbs),
      fat: goalOr(doc.goals?.fat, DEFAULT_GOALS.fat),
      waterMl: goalOr(doc.goals?.waterMl, DEFAULT_GOALS.waterMl),
      workoutsPerWeek: Math.min(7, goalOr(doc.goals?.workoutsPerWeek, DEFAULT_GOALS.workoutsPerWeek)),
    },
    settings: normalizeSettings(doc.settings),
  };
}

function normalizeSettings(raw: Partial<FitnessSettings> | undefined): FitnessSettings {
  const s = raw ?? {};
  const d = DEFAULT_SETTINGS;
  return {
    sex: s.sex === 'female' ? 'female' : 'male',
    age: Number(s.age) > 0 && Number(s.age) < 120 ? Math.round(Number(s.age)) : d.age,
    heightCm: Number(s.heightCm) > 60 && Number(s.heightCm) < 250 ? Math.round(Number(s.heightCm)) : d.heightCm,
    activity: ACTIVITY_LABELS.some(a => a.id === s.activity) ? (s.activity as ActivityLevel) : d.activity,
    goalType: (['lose', 'maintain', 'gain'] as const).includes(s.goalType as GoalType) ? (s.goalType as GoalType) : d.goalType,
    targetWeightKg: Number(s.targetWeightKg) > 0 ? Number(s.targetWeightKg) : null,
    autoCalories: !!s.autoCalories,
    units: {
      weight: s.units?.weight === 'lb' ? 'lb' : 'kg',
      height: s.units?.height === 'ft' ? 'ft' : 'cm',
      water: s.units?.water === 'oz' ? 'oz' : 'ml',
    },
    reminders: {
      meals: !!s.reminders?.meals,
      water: !!s.reminders?.water,
      workout: !!s.reminders?.workout,
    },
  };
}

export async function loadFitness(): Promise<FitnessDoc> {
  const remote = await pullMiniAppIfNewer('fitness');
  if (remote && typeof remote === 'object' && !Array.isArray(remote)) {
    await AsyncStorage.setItem(FITNESS_KEY, JSON.stringify(remote));
  }
  try {
    const doc = normalizeDoc(JSON.parse((await AsyncStorage.getItem(FITNESS_KEY)) ?? 'null'));
    // Backfill structured tables for existing users, but never without consent,
    // and never by asking from a read.
    if (hasHealthConsent()) pushFitnessStructured(doc);
    return doc;
  } catch {
    return { ...EMPTY };
  }
}

export async function saveFitness(doc: FitnessDoc): Promise<void> {
  await AsyncStorage.setItem(FITNESS_KEY, JSON.stringify(doc));
  celebrateFitnessMilestones(doc);
  // Health data leaves the device only with explicit consent (lib/privacy/healthConsent.ts).
  // Not awaited: the save is done; the question must not hold up the UI.
  void ensureHealthConsent().then(ok => {
    if (!ok) return;
    pushMiniApp('fitness', doc);
    pushFitnessStructured(doc);
  });
}

export function isSameDay(iso: string, ref = new Date()): boolean {
  const d = new Date(iso);
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth() && d.getDate() === ref.getDate();
}

export function todayMealTotals(meals: Meal[]) {
  const today = meals.filter(m => isSameDay(m.date));
  return {
    meals: today,
    calories: today.reduce((s, m) => s + m.calories, 0),
    protein: today.reduce((s, m) => s + m.protein, 0),
    carbs: today.reduce((s, m) => s + m.carbs, 0),
    fat: today.reduce((s, m) => s + m.fat, 0),
  };
}

/** The sets of an exercise: the log when there is one, else `sets` identical sets. */
export function exerciseSets(e: WorkoutExercise): SetEntry[] {
  if (e.setLog && e.setLog.length > 0) return e.setLog;
  return Array.from({ length: Math.max(0, e.sets) }, () => ({ reps: e.reps, weight: e.weight }));
}

/** The set with the highest estimated one-rep max; null when nothing was lifted with weight. */
export function topSet(e: WorkoutExercise): SetEntry | null {
  let best: SetEntry | null = null;
  for (const set of exerciseSets(e)) {
    if (set.weight <= 0) continue;
    if (!best || est1RM(set.weight, set.reps) > est1RM(best.weight, best.reps)) best = set;
  }
  return best;
}

/** A logged exercise from its sets: sets, reps and weight are the count and the top set, for everything that reads those. */
export function exerciseFromSets(name: string, setLog: SetEntry[]): WorkoutExercise {
  // A timed set counts when it has time on the clock; any other set counts when it has reps.
  const clean = setLog.filter(set => set.reps > 0 || (set.durationSec ?? 0) > 0);
  if (clean.length > 0 && clean.every(isTimedSet)) {
    return { name, sets: clean.length, reps: 0, weight: 0, setLog: clean, timed: true };
  }
  const top = topSet({ name, sets: clean.length, reps: 0, weight: 0, setLog: clean }) ?? clean[clean.length - 1] ?? { reps: 0, weight: 0 };
  return { name, sets: clean.length, reps: top.reps, weight: top.weight, setLog: clean };
}

/** A set done for time: seconds on the clock and no reps. */
export function isTimedSet(set: SetEntry): boolean {
  return (set.durationSec ?? 0) > 0 && set.reps === 0;
}

/** Total seconds on the clock across an exercise's sets; 0 for strength work. */
export function exerciseDurationSec(e: WorkoutExercise): number {
  return exerciseSets(e).reduce((sum, set) => sum + Math.max(0, set.durationSec ?? 0), 0);
}

/** Total kilometres across an exercise's sets, when any were entered; 0 otherwise. */
export function exerciseDistanceKm(e: WorkoutExercise): number {
  return exerciseSets(e).reduce((sum, set) => sum + Math.max(0, set.distanceKm ?? 0), 0);
}

/** Total seconds on the clock across a workout. */
export function workoutDurationSec(w: Workout): number {
  return w.exercises.reduce((sum, e) => sum + exerciseDurationSec(e), 0);
}

/** "45 s", "12 min", "12.5 min", "1 h 05 min": whole minutes up to an hour, then hours and minutes. */
export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec} s`;
  if (sec < 3600) {
    const min = Math.round((sec / 60) * 10) / 10;
    return `${min} min`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec - h * 3600) / 60);
  return `${h} h ${String(m).padStart(2, '0')} min`;
}

/** "3 × 10 @ 60 kg" when every set matches, "60×10 · 70×8 · 80×5 kg" when the weights differ. */
export function describeSets(e: WorkoutExercise): string {
  const sets = exerciseSets(e);
  if (sets.length === 0) return '';
  if (e.timed || sets.every(isTimedSet)) return describeTimed(sets);
  const same = sets.every(set => set.reps === sets[0].reps && set.weight === sets[0].weight);
  if (same) return `${sets.length} × ${sets[0].reps}${sets[0].weight > 0 ? ` @ ${sets[0].weight} kg` : ''}`;
  const weighted = sets.some(set => set.weight > 0);
  return sets.map(set => (weighted ? `${set.weight}×${set.reps}` : String(set.reps))).join(' · ') + (weighted ? ' kg' : ' reps');
}

/** "30 min", "30 min · 5.2 km", "3 × 2 min", "20 min + 10 min": what a timed exercise shows in the history. */
function describeTimed(sets: SetEntry[]): string {
  const km = Math.round(sets.reduce((sum, set) => sum + Math.max(0, set.distanceKm ?? 0), 0) * 100) / 100;
  const same = sets.every(set => set.durationSec === sets[0].durationSec);
  const time = sets.length === 1
    ? formatDuration(sets[0].durationSec ?? 0)
    : same
      ? `${sets.length} × ${formatDuration(sets[0].durationSec ?? 0)}`
      : sets.map(set => formatDuration(set.durationSec ?? 0)).join(' + ');
  return km > 0 ? `${time} · ${km} km` : time;
}

export function exerciseVolume(e: WorkoutExercise): number {
  return exerciseSets(e).reduce((sum, set) => sum + set.reps * Math.max(set.weight, 0), 0);
}

export function workoutVolume(w: Workout): number {
  return w.exercises.reduce((s, e) => s + exerciseVolume(e), 0);
}

export function todayWaterMl(water: WaterEntry[]): number {
  return water.filter(w => isSameDay(w.date)).reduce((s, w) => s + w.ml, 0);
}

// ── Lift progress ────────────────────────────────────────────────────────────

/** Epley estimate — comparable across rep ranges. */
export function est1RM(weight: number, reps: number): number {
  if (weight <= 0) return 0;
  return weight * (1 + reps / 30);
}

export interface LiftPoint {
  date: string;
  sets: number;
  reps: number;
  weight: number;
}

/** Per-exercise history (newest first), keyed by lowercase exercise name. */
export function liftHistory(workouts: Workout[]): Map<string, { name: string; points: LiftPoint[] }> {
  const map = new Map<string, { name: string; points: LiftPoint[] }>();
  const sorted = [...workouts].sort((a, b) => b.date.localeCompare(a.date));
  for (const w of sorted) {
    for (const e of w.exercises) {
      const top = topSet(e);
      if (!top) continue;
      const key = e.name.trim().toLowerCase();
      if (!key) continue;
      const entry = map.get(key) ?? { name: e.name.trim(), points: [] };
      entry.points.push({ date: w.date, sets: exerciseSets(e).length, reps: top.reps, weight: top.weight });
      map.set(key, entry);
    }
  }
  return map;
}

// ── Period summaries ─────────────────────────────────────────────────────────

export interface PeriodSummary {
  label: string;
  workouts: number;
  volume: number;
  avgCalories: number;
  waterPct: number;
}

function summarize(doc: FitnessDoc, from: Date, to: Date, label: string): PeriodSummary {
  const inRange = (iso: string) => { const t = new Date(iso).getTime(); return t >= from.getTime() && t < to.getTime(); };
  const workouts = doc.workouts.filter(w => inRange(w.date));
  const meals = doc.meals.filter(m => inRange(m.date));
  const water = doc.water.filter(w => inRange(w.date));
  // Local days: a late-night meal's UTC date made a phantom extra day and pulled the daily average down.
  const mealDays = new Set(meals.map(m => localDayKeyOfIso(m.date)));
  const waterDays = new Set(water.map(w => localDayKeyOfIso(w.date)));
  const totalWater = water.reduce((s, w) => s + w.ml, 0);
  return {
    label,
    workouts: workouts.length,
    volume: Math.round(workouts.reduce((s, w) => s + workoutVolume(w), 0)),
    avgCalories: mealDays.size ? Math.round(meals.reduce((s, m) => s + m.calories, 0) / mealDays.size) : 0,
    waterPct: waterDays.size ? Math.min(100, Math.round((totalWater / (waterDays.size * doc.goals.waterMl)) * 100)) : 0,
  };
}

/** This week + previous weeks (Monday-based), newest first. */
export function weeklySummaries(doc: FitnessDoc, weeks = 4): PeriodSummary[] {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const out: PeriodSummary[] = [];
  for (let i = 0; i < weeks; i++) {
    const from = new Date(monday); from.setDate(from.getDate() - 7 * i);
    const to = new Date(from); to.setDate(to.getDate() + 7);
    const label = i === 0 ? 'This week' : i === 1 ? 'Last week' : `${i} weeks ago`;
    out.push(summarize(doc, from, to, label));
  }
  return out;
}

export interface WeekPoint {
  /** Local day key (YYYY-MM-DD) of the Monday that starts the week. */
  weekStart: string;
  workouts: number;
  volume: number;
}

/** The last `weeks` Monday-based weeks, oldest first, for a chart. Weeks with no workout are zeros, not gaps. */
export function weeklyVolumeSeries(workouts: Workout[], weeks = 8, now = new Date()): WeekPoint[] {
  const todayKey = localDayKey(now);
  const mondayKey = shiftDayKey(todayKey, -((now.getDay() + 6) % 7));
  const out: WeekPoint[] = [];
  for (let i = weeks - 1; i >= 0; i--) out.push({ weekStart: shiftDayKey(mondayKey, -7 * i), workouts: 0, volume: 0 });
  for (const w of workouts) {
    const day = localDayKeyOfIso(w.date);
    const slot = out.find(p => day >= p.weekStart && day <= shiftDayKey(p.weekStart, 6));
    if (!slot) continue;
    slot.workouts += 1;
    slot.volume += workoutVolume(w);
  }
  return out.map(p => ({ ...p, volume: Math.round(p.volume) }));
}

/** Workouts in the current Monday-based week. */
export function thisWeekWorkoutCount(workouts: Workout[]): number {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return workouts.filter(w => new Date(w.date) >= monday).length;
}

/**
 * Consecutive weeks (including this one) where the weekly workout goal was
 * met — this week counts as alive if it still *can* be met.
 */
export function weeklyStreak(workouts: Workout[], goal: number): number {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  let streak = 0;
  for (let i = 0; i < 52; i++) {
    const from = new Date(monday); from.setDate(from.getDate() - 7 * i);
    const to = new Date(from); to.setDate(to.getDate() + 7);
    const count = workouts.filter(w => {
      const t = new Date(w.date).getTime();
      return t >= from.getTime() && t < to.getTime();
    }).length;
    if (count >= goal) { streak++; continue; }
    if (i === 0) continue; // current week may still get there — don't break the streak yet
    break;
  }
  return streak;
}

/** Best previous set (by est 1RM) for an exercise, from logged history. */
export function bestLiftFor(workouts: Workout[], exerciseName: string): { weight: number; reps: number; est: number } | null {
  const key = exerciseName.trim().toLowerCase();
  let best: { weight: number; reps: number; est: number } | null = null;
  for (const w of workouts) {
    for (const e of w.exercises) {
      if (e.name.trim().toLowerCase() !== key) continue;
      const top = topSet(e);
      if (!top) continue;
      const est = est1RM(top.weight, top.reps);
      if (!best || est > best.est) best = { weight: top.weight, reps: top.reps, est };
    }
  }
  return best;
}

/** Last logged stats for an exercise (most recent workout containing it). */
export function lastLiftFor(workouts: Workout[], exerciseName: string): WorkoutExercise | null {
  const key = exerciseName.trim().toLowerCase();
  const sorted = [...workouts].sort((a, b) => b.date.localeCompare(a.date));
  for (const w of sorted) {
    const hit = w.exercises.find(e => e.name.trim().toLowerCase() === key);
    if (hit) return hit;
  }
  return null;
}

/** Which exercises in `next` set a new est-1RM PR over everything in `history`. */
export function detectPRs(history: Workout[], next: Workout): { name: string; weight: number; reps: number }[] {
  const prs: { name: string; weight: number; reps: number }[] = [];
  for (const e of next.exercises) {
    const top = topSet(e);
    if (!top) continue;
    const prev = bestLiftFor(history, e.name);
    if (!prev || est1RM(top.weight, top.reps) > prev.est + 0.1) {
      prs.push({ name: e.name, weight: top.weight, reps: top.reps });
    }
  }
  return prs;
}

export function monthlySummaries(doc: FitnessDoc, months = 2): PeriodSummary[] {
  const now = new Date();
  const out: PeriodSummary[] = [];
  for (let i = 0; i < months; i++) {
    const from = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const to = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const label = i === 0 ? 'This month' : from.toLocaleDateString([], { month: 'long' });
    out.push(summarize(doc, from, to, label));
  }
  return out;
}
