import { SWITCH_THUMB } from '../../lib/ui/fixedColors';
import React, { useCallback, useEffect, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, TextInput, Pressable, Modal, StyleSheet, ScrollView, Switch, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import Svg, { Circle, Polyline, Rect } from 'react-native-svg';
import { Plus, Barbell, ForkKnife, TrendUp, Trash, X, CaretDown, CaretUp, PencilSimple, MagnifyingGlass, Drop, Minus, Play, Fire, FloppyDisk, GearSix, Star, ClockCounterClockwise, Globe } from 'phosphor-react-native';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { HeaderActionButton } from '../../components/ui/HeaderActionButton';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { EdgeFeaturePanel } from '../../components/mini-apps/EdgeFeaturePanel';
import { MiniEmptyState } from '../../components/mini-apps/MiniKit';
import { CollapsibleSection } from '../../components/mini-apps/CollapsibleSection';
import { goalsAreSet, recentWeights } from '../../lib/mini-apps/fitnessView';
import { ExerciseDemo } from '../../components/mini-apps/ExerciseDemo';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { useTheme } from '../../lib/ui/theme';
import { showToast } from '../../components/ui/Toast';
import {
  FitnessDoc, Meal, MealKind, MEAL_KINDS, Workout, WorkoutExercise, WeightEntry,
  MeasurementEntry, MEASUREMENT_FIELDS, Routine, CustomFood,
  FitnessSettings, FitnessGoals, Sex, ActivityLevel, GoalType, ACTIVITY_LABELS, computeTargets,
  loadFitness, saveFitness, todayMealTotals, todayWaterMl, workoutVolume, isSameDay,
  liftHistory, est1RM, weeklySummaries, monthlySummaries, exerciseFromSets, describeSets, weeklyVolumeSeries, type LiftPoint,
  formatDuration, workoutDurationSec, type SetEntry,
  thisWeekWorkoutCount, weeklyStreak, detectPRs, DEFAULT_GOALS, DEFAULT_SETTINGS,
} from '../../lib/mini-apps/fitness';
import { localDayKey } from '../../lib/core/localDate';
import { syncFitnessReminders } from '../../lib/mini-apps/fitnessReminders';
import { WorkoutSession } from '../../components/mini-apps/WorkoutSession';
import { ACTION_AFTER_CLOSE_MS } from '../../components/common/ActionSheet';
import { EXERCISES, EXERCISE_CATALOG, MUSCLE_GROUPS, MuscleGroup, catalogExercise, searchExercises } from '../../lib/mini-apps/exerciseLibrary';
import { FoodItem, FOOD_GROUPS, FoodGroupId, foodsForGroup, searchFoods, foodById } from '../../lib/mini-apps/foodDatabase';
import { searchOnlineFoods } from '../../lib/mini-apps/foodApi';
import { ttx } from '../../lib/i18n/i18n';
import { confirmAction } from '../../lib/ui/confirm';
import { parseAmount } from '../../lib/mini-apps/amount';

type Tab = 'meals' | 'workouts' | 'progress' | 'library';

const TABS: { key: Tab; label: string }[] = [
  { key: 'meals', label: 'Meals' },
  { key: 'workouts', label: 'Workouts' },
  { key: 'progress', label: 'Progress' },
  { key: 'library', label: 'Library' },
];

function num(v: string): number {
  const n = parseAmount(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function SheetHeader({ title, onClose }: { title: string; onClose: () => void }) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
      <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', flex: 1 }}>{title}</Text>
      <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light" accessibilityRole="button" accessibilityLabel={`Close ${title}`}><X color={colors.textMuted} size={22} /></AnimatedPressable>
    </View>
  );
}

function Field({ label, value, onChange, placeholder, keyboard = 'default', flex = 1, autoFocus }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string;
  keyboard?: 'default' | 'decimal-pad'; flex?: number; autoFocus?: boolean;
}) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{ flex }}>
      <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 }}>{label}</Text>
      <TextInput
        value={value} onChangeText={onChange} placeholder={placeholder} autoFocus={autoFocus}
        placeholderTextColor={colors.textMuted} keyboardType={keyboard}
        style={{ color: colors.text, fontSize: 15, backgroundColor: colors.surfaceHover, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 14, paddingVertical: 12 }}
      />
    </View>
  );
}

function SubmitBtn({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <AnimatedPressable onPress={onPress} scaleValue={0.96} haptic="medium" style={{ backgroundColor: colors.accent, borderRadius: radius.card, paddingVertical: 16, alignItems: 'center', shadowColor: colors.accent, shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}>
      <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: fontSizes.body }}>{label}</Text>
    </AnimatedPressable>
  );
}

// ── Add meal ─────────────────────────────────────────────────────────────────

function FoodRow({ food, fav, onTap, onStar }: { food: FoodItem; fav: boolean; onTap: () => void; onStar: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
      <Pressable onPress={onTap} style={{ flex: 1, minWidth: 0 }} accessibilityRole="button" accessibilityLabel={`Add ${food.name}`}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Text style={{ color: colors.text, fontSize: 14.5, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>{food.name}</Text>
          {food.tags?.includes('online') ? <Globe color={colors.textMuted} size={ICON_SIZE.xs} weight="bold" /> : null}
        </View>
        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 1 }}>{food.serving} {ttx("· P")} {food.protein}{ttx("g · C")} {food.carbs}{ttx("g · F")} {food.fat}g</Text>
        {(food.fiber != null || food.sugar != null || food.sodium != null) ? (
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 1 }} numberOfLines={1}>
            {[food.fiber != null ? `Fiber ${food.fiber}g` : null, food.sugar != null ? `Sugar ${food.sugar}g` : null, food.sodium != null ? `Na ${food.sodium}mg` : null].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </Pressable>
      <Text style={{ color: colors.accent, fontSize: fontSizes.label, fontWeight: '800', marginRight: 12 }}>{food.calories} {ttx("kcal")}</Text>
      <Pressable onPress={onStar} hitSlop={8} accessibilityRole="button" accessibilityLabel={fav ? `Unfavorite ${food.name}` : `Favorite ${food.name}`}>
        <Star color={fav ? colors.warning : colors.textMuted} size={18} weight={fav ? 'fill' : 'regular'} />
      </Pressable>
    </View>
  );
}

function AddMealModal({ customFoods, recentMeals, favoriteIds, onToggleFavorite, onAdd, onSaveFood, onClose }: {
  customFoods: CustomFood[];
  recentMeals: Meal[];
  favoriteIds: string[];
  onToggleFavorite: (id: string) => void;
  onAdd: (m: Meal) => void;
  onSaveFood: (f: CustomFood) => void;
  onClose: () => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<MealKind>('breakfast');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [search, setSearch] = useState('');
  const [activeFoodGroup, setActiveFoodGroup] = useState<FoodGroupId>('quick');
  const [picked, setPicked] = useState<FoodItem | null>(null);
  const [qty, setQty] = useState(1);
  const [saveToFoods, setSaveToFoods] = useState(false);
  const [fiber, setFiber] = useState('');
  const [sugar, setSugar] = useState('');
  const [sodium, setSodium] = useState('');
  const [note, setNote] = useState('');
  const [showMore, setShowMore] = useState(false);
  const [online, setOnline] = useState<FoodItem[]>([]);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const todayIso = localDayKey();
  const [mealDate, setMealDate] = useState(todayIso);
  const [mealTime, setMealTime] = useState(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  // The last 7 calendar days as quick day-picker chips.
  const dayOptions = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() - i);
    const iso = localDayKey(d);
    const label = i === 0 ? 'Today' : i === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
    return { iso, label };
  });
  // Your foods rank above the built-in database.
  const q = search.trim().toLowerCase();
  const customHits: FoodItem[] = q
    ? customFoods.filter(f => `${f.name} ${f.serving}`.toLowerCase().includes(q)).slice(0, 6)
    : activeFoodGroup === 'quick' ? customFoods.slice(0, 4) : [];
  const builtInHits = q ? searchFoods(search, 18) : foodsForGroup(activeFoodGroup, 16);
  const localHits = [...customHits, ...builtInHits.filter(f => !customHits.some(c => c.id === f.id))];
  // One unified list: your foods + built-in catalog first, then online (Open
  // Food Facts) results filling the tail, de-duped by name so a curated match
  // always wins over the crowd-sourced one.
  const localNames = new Set(localHits.map(f => f.name.trim().toLowerCase()));
  const onlineExtra = q ? online.filter(f => !localNames.has(f.name.trim().toLowerCase())) : [];
  const results = picked ? [] : [...localHits, ...onlineExtra].slice(0, 30);

  // Starred foods (from the built-in DB or your saved foods), for quick access.
  const favoriteFoods: FoodItem[] = favoriteIds
    .map(id => foodById(id) ?? customFoods.find(f => f.id === id))
    .filter((f): f is FoodItem => !!f);
  // Recently logged meals, most-recent-first and de-duped by name.
  const recentDistinct: Meal[] = (() => {
    const seen = new Set<string>();
    const out: Meal[] = [];
    for (const m of recentMeals) {
      const key = m.name.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(m);
      if (out.length >= 6) break;
    }
    return out;
  })();
  const showQuickExtras = !picked && !q && activeFoodGroup === 'quick';

  // Online food search (Open Food Facts) — debounced, cancel-on-change.
  useEffect(() => {
    if (q.length < 3 || picked) { setOnline([]); setOnlineLoading(false); return; }
    const ctrl = new AbortController();
    setOnlineLoading(true);
    const t = setTimeout(() => {
      searchOnlineFoods(search, ctrl.signal)
        .then(setOnline)
        .finally(() => setOnlineLoading(false));
    }, 500);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q, search, picked]);

  const applyFood = (food: FoodItem, q: number) => {
    setPicked(food);
    setQty(q);
    setSearch('');
    setName(q === 1 ? food.name : `${food.name} ×${q}`);
    setCalories(String(Math.round(food.calories * q)));
    setProtein(String(Math.round(food.protein * q * 10) / 10));
    setCarbs(String(Math.round(food.carbs * q * 10) / 10));
    setFat(String(Math.round(food.fat * q * 10) / 10));
    // Carry the catalog's fibre / sugar / sodium through (scaled).
    setFiber(food.fiber != null ? String(Math.round(food.fiber * q * 10) / 10) : '');
    setSugar(food.sugar != null ? String(Math.round(food.sugar * q * 10) / 10) : '');
    setSodium(food.sodium != null ? String(Math.round(food.sodium * q)) : '');
  };

  // Prefill the form from a previously logged meal (one-tap re-log).
  const applyRecent = (m: Meal) => {
    setPicked(null);
    setSearch('');
    setName(m.name);
    setKind(m.kind);
    setCalories(String(m.calories));
    setProtein(String(m.protein));
    setCarbs(String(m.carbs));
    setFat(String(m.fat));
  };

  const submit = () => {
    if (!name.trim()) { showToast('Name the meal', 'Required'); return; }
    const cal = num(calories);
    if (cal <= 0) { showToast('Enter calories', 'Required'); return; }
    if (saveToFoods && !picked) {
      onSaveFood({
        id: `custom-${Date.now()}`, name: name.trim(), serving: '1 serving',
        calories: cal, protein: num(protein), carbs: num(carbs), fat: num(fat),
      });
    }
    const time = /^\d{1,2}:\d{2}$/.test(mealTime.trim()) ? mealTime.trim().padStart(5, '0') : '12:00';
    const built = new Date(`${mealDate}T${time}:00`);
    const date = Number.isNaN(built.getTime()) ? new Date().toISOString() : built.toISOString();
    onAdd({
      id: Date.now().toString(), name: name.trim(), kind, calories: cal,
      protein: num(protein), carbs: num(carbs), fat: num(fat),
      ...(num(fiber) > 0 ? { fiber: num(fiber) } : {}),
      ...(num(sugar) > 0 ? { sugar: num(sugar) } : {}),
      ...(num(sodium) > 0 ? { sodium: num(sodium) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      date,
    });
    onClose();
  };

  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <SheetHeader title={ttx("Log Meal")} onClose={onClose} />
        <ScrollView contentContainerStyle={{ padding: 20, gap: 20 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          {/* Food database search */}
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 }}>{ttx("FOOD DATABASE")}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceHover, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 12 }}>
              <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.sm} />
              <TextInput
                value={search}
                onChangeText={t => { setSearch(t); if (picked) setPicked(null); }}
                placeholder={ttx("Search roti, dal, chicken, oats…")}
                placeholderTextColor={colors.textMuted}
                autoFocus
                style={{ flex: 1, color: colors.text, fontSize: 15, paddingHorizontal: 10, paddingVertical: 12 }}
              />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingTop: 10, paddingBottom: 2 }}>
              {FOOD_GROUPS.map(group => {
                const active = activeFoodGroup === group.id && !q;
                return (
                  <Pressable
                    key={group.id}
                    onPress={() => {
                      setPicked(null);
                      setSearch('');
                      setActiveFoodGroup(group.id);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Show ${group.label} foods`}
                  >
                    <View style={{
                      paddingVertical: 8,
                      paddingHorizontal: 12,
                      borderRadius: radius.full,
                      backgroundColor: active ? colors.accent : (colors.surfaceHover),
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: active ? 'transparent' : colors.glassBorder,
                    }}>
                      <Text style={{ color: active ? colors.bgPure : colors.textSecondary, fontSize: fontSizes.meta, fontWeight: '800' }}>
                        {group.label}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>

            {showQuickExtras && favoriteFoods.length > 0 && (
              <View style={{ marginTop: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                  <Star color={colors.warning} size={ICON_SIZE.xs} weight="fill" />
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.6 }}>{ttx("FAVORITES")}</Text>
                </View>
                {favoriteFoods.slice(0, 6).map(food => (
                  <FoodRow key={`fav-${food.id}`} food={food} fav onTap={() => applyFood(food, 1)} onStar={() => onToggleFavorite(food.id)} />
                ))}
              </View>
            )}
            {showQuickExtras && recentDistinct.length > 0 && (
              <View style={{ marginTop: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                  <ClockCounterClockwise color={colors.textMuted} size={ICON_SIZE.xs} weight="bold" />
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.6 }}>{ttx("RECENT")}</Text>
                </View>
                {recentDistinct.map(m => (
                  <Pressable key={`recent-${m.id}`} onPress={() => applyRecent(m)} accessibilityRole="button" accessibilityLabel={`Log ${m.name} again`}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '600' }} numberOfLines={1}>{m.name}</Text>
                        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 1 }}>P {m.protein}{ttx("g · C")} {m.carbs}{ttx("g · F")} {m.fat}g</Text>
                      </View>
                      <Text style={{ color: colors.accent, fontSize: fontSizes.label, fontWeight: '800' }}>{Math.round(m.calories)} {ttx("kcal")}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            )}

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, marginBottom: 2 }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>
                {q ? `${results.length} ${results.length === 1 ? 'match' : 'matches'}` : `${FOOD_GROUPS.find(g => g.id === activeFoodGroup)?.label ?? 'Quick'} picks`}
              </Text>
              {onlineLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
            </View>
            {results.map(food => (
              <FoodRow
                key={food.id}
                food={food}
                fav={favoriteIds.includes(food.id)}
                onTap={() => applyFood(food, 1)}
                onStar={() => onToggleFavorite(food.id)}
              />
            ))}
            {!picked && q.length > 0 && q.length < 3 && results.length === 0 && (
              <View style={{ paddingVertical: 18, alignItems: 'center' }}>
                <Text style={{ color: colors.textSecondary, fontSize: fontSizes.label, fontWeight: '700' }}>{ttx("Keep typing…")}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 4, textAlign: 'center' }}>
                  {ttx("Type 3+ letters to search millions of foods online too.")}
                </Text>
              </View>
            )}
            {!picked && q.length >= 3 && !onlineLoading && results.length === 0 && (
              <View style={{ paddingVertical: 18, alignItems: 'center' }}>
                <Text style={{ color: colors.textSecondary, fontSize: fontSizes.label, fontWeight: '700' }}>{ttx("No matches")}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 4, textAlign: 'center' }}>
                  {ttx("Nothing found offline or online. Enter calories/macros below and save it to My foods.")}
                </Text>
              </View>
            )}
            {picked && (
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12, backgroundColor: colors.accent + '12', borderRadius: radius.card, borderWidth: 1, borderColor: colors.accent + '33', padding: 12 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: 14.5, fontWeight: '700' }}>{picked.name}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 1 }}>{ttx("Amount:")} {qty} × {picked.serving}</Text>
                </View>
                <AnimatedPressable onPress={() => applyFood(picked, Math.max(0.25, Math.round((qty - 0.5) * 100) / 100))} scaleValue={0.85} haptic="light" style={{ backgroundColor: colors.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.07)', borderRadius: radius.md, padding: 8 }}>
                  <Minus color={colors.text} size={ICON_SIZE.xs} weight="bold" />
                </AnimatedPressable>
                {/* Custom quantity — type any exact multiplier; keyed to qty so
                    the +/- buttons re-sync it, blur/done applies what you typed. */}
                <TextInput
                  key={`qty-${picked.id}-${qty}`}
                  defaultValue={String(qty)}
                  onEndEditing={(e) => {
                    const n = parseAmount(e.nativeEvent.text.replace(/[^0-9.,]/g, ''));
                    applyFood(picked, Number.isFinite(n) && n > 0 ? n : 1);
                  }}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  selectTextOnFocus
                  accessibilityLabel={ttx("Quantity")}
                  style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '800', marginHorizontal: 6, minWidth: 44, textAlign: 'center', fontVariant: ['tabular-nums'], paddingVertical: 4 }}
                />
                <AnimatedPressable onPress={() => applyFood(picked, Math.round((qty + 0.5) * 100) / 100)} scaleValue={0.85} haptic="light" style={{ backgroundColor: colors.accent, borderRadius: radius.md, padding: 8 }}>
                  <Plus color={colors.bgPure} size={ICON_SIZE.xs} weight="bold" />
                </AnimatedPressable>
              </View>
            )}
            {picked && (
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                {[0.25, 0.5, 1, 1.5, 2, 3].map(p => {
                  const active = qty === p;
                  const label = p === 0.25 ? '¼' : p === 0.5 ? '½' : p === 1.5 ? '1½' : `${p}×`;
                  return (
                    <Pressable key={p} onPress={() => applyFood(picked, p)} style={{ flex: 1, minWidth: 44 }} accessibilityRole="button" accessibilityLabel={`Portion ${label}`}>
                      <View style={{ paddingVertical: 8, borderRadius: radius.md, alignItems: 'center', backgroundColor: active ? colors.accent : (colors.surfaceHover), borderWidth: StyleSheet.hairlineWidth, borderColor: active ? 'transparent' : colors.glassBorder }}>
                        <Text style={{ color: active ? colors.bgPure : colors.textSecondary, fontSize: 12.5, fontWeight: '700' }}>{label}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {/* Day — log a meal for today or a recent day. */}
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 }}>{ttx("DAY")}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {dayOptions.map(d => {
                const active = mealDate === d.iso;
                return (
                  <Pressable key={d.iso} onPress={() => setMealDate(d.iso)} accessibilityRole="button" accessibilityLabel={d.label}>
                    <View style={{ paddingVertical: 9, paddingHorizontal: 14, borderRadius: radius.full, backgroundColor: active ? colors.accent : (colors.surfaceHover), borderWidth: StyleSheet.hairlineWidth, borderColor: active ? 'transparent' : colors.glassBorder }}>
                      <Text style={{ color: active ? colors.bgPure : colors.textSecondary, fontSize: 12.5, fontWeight: '700' }}>{d.label}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginTop: 14, marginBottom: 8 }}>{ttx("TIME")}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <View style={{ backgroundColor: colors.surfaceHover, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 10 }}>
                <TextInput
                  value={mealTime}
                  onChangeText={setMealTime}
                  placeholder={ttx("HH:MM")}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                  accessibilityLabel={ttx("Meal time")}
                  style={{ color: colors.text, fontSize: 15, fontWeight: '800', paddingVertical: 10, minWidth: 64, textAlign: 'center', fontVariant: ['tabular-nums'] }}
                />
              </View>
              {([['Now', ''], ['Morning', '08:00'], ['Noon', '13:00'], ['Evening', '19:00'], ['Night', '22:00']] as const).map(([label, val]) => (
                <Pressable
                  key={label}
                  onPress={() => {
                    if (val) { setMealTime(val); return; }
                    const d = new Date();
                    setMealTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
                  }}
                  accessibilityRole="button" accessibilityLabel={label}
                >
                  <View style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.full, backgroundColor: mealTime === val ? colors.accent : (colors.surfaceHover), borderWidth: StyleSheet.hairlineWidth, borderColor: mealTime === val ? 'transparent' : colors.glassBorder }}>
                    <Text style={{ color: mealTime === val ? colors.bgPure : colors.textSecondary, fontSize: 12.5, fontWeight: '700' }}>{label}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>

          <Field label={ttx("MEAL")} value={name} onChange={setName} placeholder={ttx("e.g. Paneer wrap, Oats + banana")} />
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 }}>{ttx("WHEN")}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {MEAL_KINDS.map(k => (
                <Pressable key={k.kind} onPress={() => setKind(k.kind)} style={{ flex: 1 }}>
                  <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: kind === k.kind ? colors.accent : (colors.surfaceHover), borderWidth: StyleSheet.hairlineWidth, borderColor: kind === k.kind ? 'transparent' : colors.glassBorder }}>
                    <Text style={{ color: kind === k.kind ? colors.bgPure : colors.text, fontWeight: '700', fontSize: fontSizes.meta }}>{k.label}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
          <Field label={ttx("CALORIES (kcal)")} value={calories} onChange={setCalories} placeholder="450" keyboard="decimal-pad" />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Field label={ttx("PROTEIN (g)")} value={protein} onChange={setProtein} placeholder="0" keyboard="decimal-pad" />
            <Field label={ttx("CARBS (g)")} value={carbs} onChange={setCarbs} placeholder="0" keyboard="decimal-pad" />
            <Field label={ttx("FAT (g)")} value={fat} onChange={setFat} placeholder="0" keyboard="decimal-pad" />
          </View>

          {/* More detail — optional fiber / sugar / note. */}
          <Pressable onPress={() => setShowMore(v => !v)} accessibilityRole="button">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {showMore ? <CaretUp color={colors.accent} size={ICON_SIZE.xs} weight="bold" /> : <CaretDown color={colors.accent} size={ICON_SIZE.xs} weight="bold" />}
              <Text style={{ color: colors.accent, fontSize: 12.5, fontWeight: '700' }}>{showMore ? 'Hide extra detail' : 'Add fiber, sugar, or a note'}</Text>
            </View>
          </Pressable>
          {showMore && (
            <>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Field label={ttx("FIBER (g)")} value={fiber} onChange={setFiber} placeholder="0" keyboard="decimal-pad" />
                <Field label={ttx("SUGAR (g)")} value={sugar} onChange={setSugar} placeholder="0" keyboard="decimal-pad" />
                <Field label={ttx("SODIUM (mg)")} value={sodium} onChange={setSodium} placeholder="0" keyboard="decimal-pad" />
              </View>
              <Field label={ttx("NOTE")} value={note} onChange={setNote} placeholder={ttx("e.g. post-workout, home-cooked, extra cheese")} />
            </>
          )}

          {!picked && name.trim().length > 0 && (
            <Pressable onPress={() => setSaveToFoods(v => !v)}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{
                  width: 22, height: 22, borderRadius: 7,
                  alignItems: 'center', justifyContent: 'center',
                  backgroundColor: saveToFoods ? colors.accent : 'transparent',
                  borderWidth: saveToFoods ? 0 : 1.5, borderColor: colors.glassBorder,
                }}>
                  {saveToFoods && <FloppyDisk color={colors.bgPure} size={ICON_SIZE.xs} weight="fill" />}
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: fontSizes.label }}>
                  {ttx("Save to my foods for next time")}
                </Text>
              </View>
            </Pressable>
          )}
          <SubmitBtn label={ttx("Log Meal")} onPress={submit} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ── Fitness settings (profile, goal, targets, units, reminders) ──────────────

function SectionLabel({ children }: { children: string }) {
  const { colors, fontSizes } = useTheme();
  return <Text style={{ color: colors.accent, fontSize: fontSizes.caption, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginBottom: 10, marginTop: 4 }}>{children}</Text>;
}

function Seg<T extends string | number>({ label, value, options, onChange }: { label?: string; value: T; options: { v: T; label: string; hint?: string }[]; onChange: (v: T) => void }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View>
      {label ? <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 }}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {options.map(o => {
          const active = o.v === value;
          return (
            <Pressable key={String(o.v)} onPress={() => onChange(o.v)} style={{ flex: 1, minWidth: 64 }}>
              <View style={{ paddingVertical: 10, paddingHorizontal: 6, borderRadius: radius.md, alignItems: 'center', backgroundColor: active ? colors.accent : (colors.surfaceHover), borderWidth: StyleSheet.hairlineWidth, borderColor: active ? 'transparent' : colors.glassBorder }}>
                <Text style={{ color: active ? colors.bgPure : colors.text, fontWeight: '700', fontSize: 12.5 }} numberOfLines={1}>{o.label}</Text>
                {o.hint ? <Text style={{ color: active ? 'rgba(255,255,255,0.8)' : colors.textMuted, fontSize: 9.5, marginTop: 1 }} numberOfLines={1}>{o.hint}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function ToggleRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '600' }}>{label}</Text>
        {hint ? <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }}>{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent, false: colors.border }} thumbColor={value ? colors.onAccent : SWITCH_THUMB} />
    </View>
  );
}

function SettingsModal({ doc, weightKg, onSave, onClose }: {
  doc: FitnessDoc;
  weightKg: number;
  onSave: (settings: FitnessSettings, goals: FitnessGoals) => void;
  onClose: () => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  const s0 = doc.settings;
  const [sex, setSex] = useState<Sex>(s0.sex);
  const [age, setAge] = useState(String(s0.age));
  const [height, setHeight] = useState(String(s0.heightCm));
  const [activity, setActivity] = useState<ActivityLevel>(s0.activity);
  const [goalType, setGoalType] = useState<GoalType>(s0.goalType);
  const [targetW, setTargetW] = useState(s0.targetWeightKg ? String(s0.targetWeightKg) : '');
  const [auto, setAuto] = useState(s0.autoCalories);
  const [wUnit, setWUnit] = useState(s0.units.weight);
  const [hUnit, setHUnit] = useState(s0.units.height);
  const [waterUnit, setWaterUnit] = useState(s0.units.water);
  const [remMeals, setRemMeals] = useState(s0.reminders.meals);
  const [remWater, setRemWater] = useState(s0.reminders.water);
  const [remWorkout, setRemWorkout] = useState(s0.reminders.workout);
  const [cal, setCal] = useState(String(doc.goals.calories));
  const [protein, setProtein] = useState(String(doc.goals.protein));
  const [carbs, setCarbs] = useState(String(doc.goals.carbs));
  const [fat, setFat] = useState(String(doc.goals.fat));
  const [water, setWater] = useState(String(doc.goals.waterMl));
  const [weekly, setWeekly] = useState(doc.goals.workoutsPerWeek);

  const build = (): FitnessSettings => ({
    sex, age: num(age), heightCm: num(height), activity, goalType,
    targetWeightKg: num(targetW) > 0 ? num(targetW) : null, autoCalories: auto,
    units: { weight: wUnit, height: hUnit, water: waterUnit },
    reminders: { meals: remMeals, water: remWater, workout: remWorkout },
  });
  const preview = computeTargets(build(), weightKg);

  const submit = () => {
    const settings = build();
    if (settings.age <= 0 || settings.heightCm <= 0) { showToast('Add your age and height', 'Required'); return; }
    const goals = auto
      ? computeTargets(settings, weightKg)
      : { calories: num(cal), protein: num(protein), carbs: num(carbs), fat: num(fat), waterMl: num(water), workoutsPerWeek: weekly };
    if (Object.values(goals).some(v => v <= 0)) { showToast('Enter valid targets', 'Required'); return; }
    onSave(settings, goals); onClose();
  };

  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <SheetHeader title={ttx("Fitness Settings")} onClose={onClose} />
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18, paddingBottom: 60 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          <SectionLabel>{ttx("Body")}</SectionLabel>
          <Seg label={ttx("SEX")} value={sex} onChange={setSex} options={[{ v: 'male', label: 'Male' }, { v: 'female', label: 'Female' }]} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Field label={ttx("AGE")} value={age} onChange={setAge} keyboard="decimal-pad" />
            <Field label={`HEIGHT (${hUnit})`} value={height} onChange={setHeight} keyboard="decimal-pad" />
          </View>
          <Seg label={ttx("ACTIVITY LEVEL")} value={activity} onChange={setActivity} options={ACTIVITY_LABELS.map(a => ({ v: a.id, label: a.label, hint: a.hint }))} />

          <SectionLabel>{ttx("Goal")}</SectionLabel>
          <Seg label={ttx("I WANT TO")} value={goalType} onChange={setGoalType} options={[{ v: 'lose', label: 'Lose' }, { v: 'maintain', label: 'Maintain' }, { v: 'gain', label: 'Gain' }]} />
          <Field label={`TARGET WEIGHT (${wUnit}) — optional`} value={targetW} onChange={setTargetW} keyboard="decimal-pad" />

          <SectionLabel>{ttx("Daily Targets")}</SectionLabel>
          <ToggleRow label={ttx("Auto-calculate from my profile")} hint={`Estimated: ${preview.calories} kcal · ${preview.protein}p / ${preview.carbs}c / ${preview.fat}f`} value={auto} onChange={setAuto} />
          {auto ? (
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {[['Calories', `${preview.calories}`], ['Protein', `${preview.protein}g`], ['Carbs', `${preview.carbs}g`], ['Fat', `${preview.fat}g`], ['Water', `${preview.waterMl}ml`]].map(([l, v]) => (
                <View key={l} style={{ flexGrow: 1, minWidth: 90, borderRadius: radius.md, padding: 12, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
                  <Text style={{ color: colors.accent, fontSize: 18, fontWeight: '800' }}>{v}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 1 }}>{l}</Text>
                </View>
              ))}
            </View>
          ) : (
            <>
              <Field label={ttx("CALORIES (kcal / day)")} value={cal} onChange={setCal} keyboard="decimal-pad" />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Field label={ttx("PROTEIN (g)")} value={protein} onChange={setProtein} keyboard="decimal-pad" />
                <Field label={ttx("CARBS (g)")} value={carbs} onChange={setCarbs} keyboard="decimal-pad" />
                <Field label={ttx("FAT (g)")} value={fat} onChange={setFat} keyboard="decimal-pad" />
              </View>
              <Field label={`WATER (${waterUnit} / day)`} value={water} onChange={setWater} keyboard="decimal-pad" />
            </>
          )}
          <Seg label={ttx("WORKOUTS / WEEK")} value={weekly} onChange={setWeekly} options={[2, 3, 4, 5, 6].map(n => ({ v: n, label: String(n) }))} />

          <SectionLabel>{ttx("Units")}</SectionLabel>
          <Seg label={ttx("WEIGHT")} value={wUnit} onChange={setWUnit} options={[{ v: 'kg', label: 'kg' }, { v: 'lb', label: 'lb' }]} />
          <Seg label={ttx("HEIGHT")} value={hUnit} onChange={setHUnit} options={[{ v: 'cm', label: 'cm' }, { v: 'ft', label: 'ft/in' }]} />
          <Seg label={ttx("WATER")} value={waterUnit} onChange={setWaterUnit} options={[{ v: 'ml', label: 'ml' }, { v: 'oz', label: 'oz' }]} />

          <SectionLabel>{ttx("Reminders")}</SectionLabel>
          <ToggleRow label={ttx("Log your meals")} hint={ttx("A daily nudge to track what you ate")} value={remMeals} onChange={setRemMeals} />
          <ToggleRow label={ttx("Drink water")} hint={ttx("Gentle reminders through the day")} value={remWater} onChange={setRemWater} />
          <ToggleRow label={ttx("Workout")} hint={ttx("Stay on track with your weekly target")} value={remWorkout} onChange={setRemWorkout} />

          <SubmitBtn label={ttx("Save Settings")} onPress={submit} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ── Add workout ──────────────────────────────────────────────────────────────

interface DraftSet { reps: string; weight: string; minutes: string; km: string }
interface DraftExercise {
  name: string; sets: string; reps: string; weight: string;
  /** Logging a session: one row per set, each with its own weight. */
  setRows: DraftSet[];
  /** Done against a clock (a run, a plank): minutes, and kilometres if you like, are asked for instead of reps and weight. */
  timed: boolean;
  /** The person picked Reps or Time themselves, so typing a name no longer changes it. */
  timedTouched: boolean;
  /** A routine plans one timed block: its minutes and kilometres. */
  minutes: string; km: string;
}
const emptyDraft = (): DraftExercise => ({
  name: '', sets: '3', reps: '10', weight: '', setRows: [{ reps: '10', weight: '', minutes: '', km: '' }],
  timed: false, timedTouched: false, minutes: '', km: '',
});

/** Minutes as the person types them: 12.5, not 750 seconds. */
const minutesText = (sec: number) => (sec > 0 ? String(Math.round((sec / 60) * 10) / 10) : '');

/** A saved exercise back into the sheet, for editing a routine. */
function draftFromExercise(e: WorkoutExercise): DraftExercise {
  if (e.timed) {
    const first = e.setLog?.[0];
    const minutes = minutesText(first?.durationSec ?? 0);
    const km = first?.distanceKm && first.distanceKm > 0 ? String(first.distanceKm) : '';
    return { ...emptyDraft(), name: e.name, timed: true, timedTouched: true, minutes, km, setRows: [{ reps: '10', weight: '', minutes, km }] };
  }
  const weight = e.weight > 0 ? String(e.weight) : '';
  return { ...emptyDraft(), name: e.name, sets: String(e.sets), reps: String(e.reps), weight, setRows: [{ reps: String(e.reps), weight, minutes: '', km: '' }] };
}

/** One timed set from what the sheet holds: seconds on the clock, and kilometres when entered. */
function timedSet(minutes: string, km: string): SetEntry {
  const distance = num(km);
  return { reps: 0, weight: 0, durationSec: Math.round(num(minutes) * 60), ...(distance > 0 ? { distanceKm: distance } : {}) };
}

const REST_OPTIONS = [60, 90, 120, 180];

function AddWorkoutModal({ mode = 'log', initial, onAdd, onSaveRoutine, onStartLive, onClose }: {
  mode?: 'log' | 'routine';
  initial?: Routine | null;
  onAdd?: (w: Workout) => void;
  onSaveRoutine?: (r: Routine) => void;
  /** Log mode: run what is typed as a live session, with the clock and the rest timer. */
  onStartLive?: (r: Routine) => void;
  onClose: () => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [rows, setRows] = useState<DraftExercise[]>(() =>
    initial?.exercises.length
      ? initial.exercises.map(draftFromExercise)
      : [emptyDraft()],
  );
  const [restSec, setRestSec] = useState(initial?.restSec ?? 90);
  const [suggestFor, setSuggestFor] = useState<number | null>(null);

  const setRow = (i: number, patch: Partial<DraftExercise>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const suggestions = suggestFor != null ? searchExercises(rows[suggestFor]?.name ?? '') : [];

  const setSetRow = (i: number, k: number, patch: Partial<DraftSet>) =>
    setRow(i, { setRows: rows[i].setRows.map((r, j) => (j === k ? { ...r, ...patch } : r)) });
  // A new set starts as a copy of the last one: most sets repeat or step the weight a little.
  const addSetRow = (i: number) => {
    const last = rows[i].setRows[rows[i].setRows.length - 1] ?? { reps: '10', weight: '', minutes: '', km: '' };
    setRow(i, { setRows: [...rows[i].setRows, { ...last }] });
  };

  const buildExercises = (): WorkoutExercise[] => rows
    .filter(r => r.name.trim())
    .map(r => {
      const name = r.name.trim();
      // A timed exercise is minutes (and kilometres), never reps and weight. A routine plans one block of it.
      if (r.timed) return exerciseFromSets(name, mode === 'routine' ? [timedSet(r.minutes, r.km)] : r.setRows.map(set => timedSet(set.minutes, set.km)));
      return mode === 'routine'
        ? { name, sets: Math.max(1, Math.round(num(r.sets))), reps: Math.max(1, Math.round(num(r.reps))), weight: num(r.weight) }
        : exerciseFromSets(name, r.setRows.map(set => ({ reps: Math.round(num(set.reps)), weight: num(set.weight) })));
    })
    .filter(e => e.sets > 0);

  // The same rows as a routine, to run live. Each set's weight is carried as the planned weight of the first.
  const startLive = () => {
    // A timed exercise keeps its planned minutes (the live session runs a clock for it); the rest is just sets, reps and weight.
    const exercises = buildExercises().map(e => (e.timed ? e : { name: e.name, sets: e.sets, reps: e.reps, weight: e.weight }));
    if (exercises.length === 0) { showToast('Add at least one exercise', 'Required'); return; }
    onStartLive?.({ id: Date.now().toString(), title: title.trim() || 'Workout', exercises, restSec });
    onClose();
  };

  const submit = () => {
    const exercises = buildExercises();
    if (exercises.length === 0) { showToast('Add at least one exercise', 'Required'); return; }
    if (mode === 'routine') {
      onSaveRoutine?.({ id: initial?.id ?? Date.now().toString(), title: title.trim() || 'Routine', exercises, restSec });
    } else {
      onAdd?.({ id: Date.now().toString(), title: title.trim() || 'Workout', exercises, date: new Date().toISOString() });
    }
    onClose();
  };

  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <SheetHeader title={mode === 'routine' ? (initial ? 'Edit Routine' : 'New Routine') : 'Log Workout'} onClose={onClose} />
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          <Field
            label={mode === 'routine' ? 'ROUTINE NAME' : 'SESSION'}
            value={title} onChange={setTitle}
            placeholder={ttx("e.g. Push day, Legs")} autoFocus={!initial}
          />
          {rows.map((row, i) => (
            <GlassPanel key={i} variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 }}>{`EXERCISE ${i + 1}`}</Text>
                  <TextInput
                    value={row.name}
                    onChangeText={v => {
                      // Typing a catalog name sets Reps or Time for it, unless the person already chose.
                      const hit = catalogExercise(v);
                      setRow(i, { name: v, ...(hit && !row.timedTouched ? { timed: hit.timed === true } : {}) });
                      setSuggestFor(i);
                    }}
                    onFocus={() => setSuggestFor(i)}
                    placeholder={ttx("Search 100+ exercises…")}
                    placeholderTextColor={colors.textMuted}
                    style={{ color: colors.text, fontSize: 15, backgroundColor: colors.surfaceHover, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 14, paddingVertical: 12 }}
                  />
                </View>
                {rows.length > 1 && (
                  <AnimatedPressable onPress={() => setRows(rows.filter((_, j) => j !== i))} scaleValue={0.85} haptic="light" style={{ paddingBottom: 12 }} accessibilityRole="button" accessibilityLabel={`Remove exercise ${i + 1}`}>
                    <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
                  </AnimatedPressable>
                )}
              </View>
              {suggestFor === i && suggestions.length > 0 && !suggestions.some(s => s.name === row.name) && (
                <View>
                  {suggestions.map(s => (
                    <Pressable key={s.id} onPress={() => { setRow(i, { name: s.name, timed: s.timed === true, timedTouched: false }); setSuggestFor(null); }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
                        <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '600', flex: 1 }}>{s.name}</Text>
                        <Text style={{ color: colors.textMuted, fontSize: 11.5 }}>{s.muscle} · {s.equipment}</Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {([['Reps & weight', false], ['Time', true]] as const).map(([label, timed]) => (
                  <Pressable
                    key={label}
                    onPress={() => setRow(i, { timed, timedTouched: true })}
                    accessibilityRole="button"
                    accessibilityState={{ selected: row.timed === timed }}
                    accessibilityLabel={ttx(label)}
                  >
                    <View style={{ paddingVertical: 7, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: row.timed === timed ? colors.accent : colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
                      <Text style={{ color: row.timed === timed ? colors.bgPure : colors.text, fontWeight: '700', fontSize: fontSizes.small }}>{ttx(label)}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
              {mode === 'routine' ? (
                row.timed ? (
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Field label={ttx("MIN")} value={row.minutes} onChange={v => setRow(i, { minutes: v })} keyboard="decimal-pad" />
                    <Field label={ttx("KM")} value={row.km} onChange={v => setRow(i, { km: v })} placeholder={ttx("optional")} keyboard="decimal-pad" />
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Field label={ttx("SETS")} value={row.sets} onChange={v => setRow(i, { sets: v })} keyboard="decimal-pad" />
                    <Field label={ttx("REPS")} value={row.reps} onChange={v => setRow(i, { reps: v })} keyboard="decimal-pad" />
                    <Field label={ttx("KG")} value={row.weight} onChange={v => setRow(i, { weight: v })} placeholder={ttx("0 = body")} keyboard="decimal-pad" />
                  </View>
                )
              ) : (
                <View style={{ gap: 8 }}>
                  {row.setRows.map((set, k) => (
                    <View key={k} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
                      <Text style={{ color: colors.textMuted, fontSize: 13, fontWeight: '700', width: 44, paddingBottom: 14 }}>{ttx("Set")} {k + 1}</Text>
                      {row.timed ? (
                        <>
                          <Field label={ttx("MIN")} value={set.minutes} onChange={v => setSetRow(i, k, { minutes: v })} keyboard="decimal-pad" />
                          <Field label={ttx("KM")} value={set.km} onChange={v => setSetRow(i, k, { km: v })} placeholder={ttx("optional")} keyboard="decimal-pad" />
                        </>
                      ) : (
                        <>
                          <Field label={ttx("KG")} value={set.weight} onChange={v => setSetRow(i, k, { weight: v })} placeholder={ttx("0 = body")} keyboard="decimal-pad" />
                          <Field label={ttx("REPS")} value={set.reps} onChange={v => setSetRow(i, k, { reps: v })} keyboard="decimal-pad" />
                        </>
                      )}
                      {row.setRows.length > 1 && (
                        <AnimatedPressable onPress={() => setRow(i, { setRows: row.setRows.filter((_, j) => j !== k) })} scaleValue={0.85} haptic="light" style={{ paddingBottom: 12 }} accessibilityRole="button" accessibilityLabel={`Remove set ${k + 1}`}>
                          <X color={colors.textMuted} size={ICON_SIZE.sm} />
                        </AnimatedPressable>
                      )}
                    </View>
                  ))}
                  <Pressable onPress={() => addSetRow(i)} hitSlop={6} accessibilityRole="button" accessibilityLabel={ttx(row.timed ? "Add interval" : "Add set")}>
                    <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '700', paddingVertical: 4 }}>+ {ttx(row.timed ? "Add interval" : "Add set")}</Text>
                  </Pressable>
                </View>
              )}
            </GlassPanel>
          ))}
          <Pressable onPress={() => setRows([...rows, emptyDraft()])}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.accentMuted, borderStyle: 'dashed' }}>
              <Plus color={colors.accent} size={ICON_SIZE.sm} weight="bold" />
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: fontSizes.label }}>{ttx("Add exercise")}</Text>
            </View>
          </Pressable>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 }}>{ttx("REST BETWEEN SETS")}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {REST_OPTIONS.map(sec => (
                <Pressable key={sec} onPress={() => setRestSec(sec)} style={{ flex: 1 }}>
                  <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: restSec === sec ? colors.accent : (colors.surfaceHover), borderWidth: StyleSheet.hairlineWidth, borderColor: restSec === sec ? 'transparent' : colors.glassBorder }}>
                    <Text style={{ color: restSec === sec ? colors.bgPure : colors.text, fontWeight: '700', fontSize: fontSizes.small }}>{sec}s</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
          {mode === 'log' && onStartLive && (
            <Pressable onPress={startLive} accessibilityRole="button" accessibilityLabel={ttx("Start live workout")}>
              <View style={{ paddingVertical: 14, borderRadius: radius.md, alignItems: 'center', borderWidth: 1, borderColor: colors.accent }}>
                <Text style={{ color: colors.accent, fontWeight: '800', fontSize: fontSizes.label }}>{ttx("Start live workout")}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 2 }}>{ttx("Timer and rest countdown, log each set as you go")}</Text>
              </View>
            </Pressable>
          )}
          <SubmitBtn label={mode === 'routine' ? 'Save Routine' : 'Save Workout'} onPress={submit} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ── Measurements ─────────────────────────────────────────────────────────────

function MeasurementModal({ latest, onAdd, onClose }: {
  latest: MeasurementEntry | undefined; onAdd: (m: MeasurementEntry) => void; onClose: () => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(MEASUREMENT_FIELDS.map(f => [f.key, latest?.[f.key] ? String(latest[f.key]) : ''])),
  );

  const submit = () => {
    const entry: MeasurementEntry = { id: Date.now().toString(), date: new Date().toISOString() };
    let any = false;
    for (const f of MEASUREMENT_FIELDS) {
      const v = num(values[f.key]);
      if (v > 0) { entry[f.key] = v; any = true; }
    }
    if (!any) { showToast('Enter at least one measurement', 'Required'); return; }
    onAdd(entry);
    onClose();
  };

  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <SheetHeader title={ttx("Body Measurements")} onClose={onClose} />
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, lineHeight: 20 }}>
            {ttx("All in centimetres. Fill only what you measured. The rest carries over on the trend.")}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {MEASUREMENT_FIELDS.map(f => (
              <View key={f.key} style={{ width: '47%', flexGrow: 1 }}>
                <Field
                  label={`${f.label.toUpperCase()} (cm)`}
                  value={values[f.key]}
                  onChange={v => setValues({ ...values, [f.key]: v })}
                  keyboard="decimal-pad"
                  placeholder="-"
                />
              </View>
            ))}
          </View>
          <SubmitBtn label={ttx("Save Measurements")} onPress={submit} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ── Progress chart ───────────────────────────────────────────────────────────

const chartDate = (iso: string) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });

function WeightChart({ entries, colors }: { entries: WeightEntry[]; colors: any }) {
  const W = 300; const H = 120; const PADX = 10; const PADY = 14;
  const pts = [...entries].sort((a, b) => a.date.localeCompare(b.date)).slice(-20);
  if (pts.length < 2) return null;
  const kgs = pts.map(p => p.kg);
  const min = Math.min(...kgs); const max = Math.max(...kgs);
  const span = Math.max(max - min, 0.5);
  const x = (i: number) => PADX + (i / (pts.length - 1)) * (W - PADX * 2);
  const y = (kg: number) => PADY + (1 - (kg - min) / span) * (H - PADY * 2);
  const points = pts.map((p, i) => `${x(i)},${y(p.kg)}`).join(' ');
  return (
    <View>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        <Polyline points={points} fill="none" stroke={colors.accent} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p, i) => (
          <Circle key={p.id} cx={x(i)} cy={y(p.kg)} r={i === pts.length - 1 ? 4.5 : 2.5} fill={i === pts.length - 1 ? colors.accent : colors.textMuted} />
        ))}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {/* The x axis is time: label the first and last entry by date. Min and
            max kg here read as start and end weights, which they are not. */}
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{chartDate(pts[0].date)}</Text>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{chartDate(pts[pts.length - 1].date)}</Text>
      </View>
    </View>
  );
}


/** A line through `values` (oldest first), scaled to its own min and max. */
function chartLine(values: number[], W: number, H: number, padX: number, padY: number) {
  const min = Math.min(...values); const max = Math.max(...values);
  const span = Math.max(max - min, 1e-6);
  const flat = max - min < 1e-6;
  const x = (i: number) => (values.length === 1 ? W / 2 : padX + (i / (values.length - 1)) * (W - padX * 2));
  const y = (v: number) => (flat ? H / 2 : padY + (1 - (v - min) / span) * (H - padY * 2));
  return { min, max, pts: values.map((v, i) => ({ x: x(i), y: y(v) })) };
}

/** The small trend line beside a lift: estimated one-rep max, oldest to newest. */
function Sparkline({ values, color, muted }: { values: number[]; color: string; muted: string }) {
  if (values.length < 2) return null;
  const W = 64; const H = 26;
  const { pts } = chartLine(values, W, H, 3, 4);
  const last = pts[pts.length - 1];
  return (
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Polyline points={pts.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={muted} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={last.x} cy={last.y} r={3} fill={color} />
    </Svg>
  );
}

/** One lift over time: the estimated one-rep max of its best set each session, with its range and dates. */
function LiftChart({ points, colors }: { points: LiftPoint[]; colors: any }) {
  const sessions = [...points].reverse().slice(-20); // points are newest first
  if (sessions.length < 2) {
    return <Text style={{ color: colors.textMuted, fontSize: 12.5, paddingBottom: 10 }}>{ttx("Log this lift once more to see a trend.")}</Text>;
  }
  const W = 300; const H = 110;
  const vals = sessions.map(p => est1RM(p.weight, p.reps));
  const { min, max, pts } = chartLine(vals, W, H, 10, 14);
  return (
    <View style={{ paddingBottom: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{ttx("est 1RM")}</Text>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{Math.round(min)}–{Math.round(max)} {ttx("kg")}</Text>
      </View>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        <Polyline points={pts.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={colors.accent} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p, i) => (
          <Circle key={i} cx={p.x} cy={p.y} r={i === pts.length - 1 ? 4.5 : 2.5} fill={i === pts.length - 1 ? colors.accent : colors.textMuted} />
        ))}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{chartDate(sessions[0].date)}</Text>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{chartDate(sessions[sessions.length - 1].date)}</Text>
      </View>
    </View>
  );
}

/** Training volume (kg lifted) for each of the last weeks; the current week is the filled bar. */
function VolumeBars({ series, colors }: { series: { weekStart: string; workouts: number; volume: number }[]; colors: any }) {
  const W = 300; const H = 96; const gap = 8;
  const max = Math.max(...series.map(p => p.volume), 1);
  const bw = (W - gap * (series.length - 1)) / series.length;
  return (
    <View>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        {series.map((p, i) => {
          const h = p.volume > 0 ? Math.max(4, (p.volume / max) * (H - 6)) : 2;
          const current = i === series.length - 1;
          return <Rect key={p.weekStart} x={i * (bw + gap)} y={H - h} width={bw} height={h} rx={3} fill={current ? colors.accent : colors.textMuted} opacity={current ? 1 : p.volume > 0 ? 0.55 : 0.25} />;
        })}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{chartDate(`${series[0].weekStart}T12:00:00`)}</Text>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>{ttx("This week")}</Text>
      </View>
    </View>
  );
}

// ── Screen ───────────────────────────────────────────────────────────────────

export default function FitnessApp() {
  const { colors, font, radius, fontSizes } = useTheme();
  const [doc, setDoc] = useState<FitnessDoc | null>(null);
  const [tab, setTab] = useState<Tab>('meals');
  const [showAddMeal, setShowAddMeal] = useState(false);
  const [showAddWorkout, setShowAddWorkout] = useState(false);
  const [openLift, setOpenLift] = useState<string | null>(null);
  const [showGoals, setShowGoals] = useState(false);
  const [weightInput, setWeightInput] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showMeasure, setShowMeasure] = useState(false);
  const [routineEditor, setRoutineEditor] = useState<Routine | 'new' | null>(null);
  const [activeRoutine, setActiveRoutine] = useState<Routine | null>(null);
  const [libQuery, setLibQuery] = useState('');
  const [libGroup, setLibGroup] = useState<MuscleGroup | 'All'>('All');
  const [showAllWeights, setShowAllWeights] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const toggleSection = (key: string) => setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
  const { vAction, vValue } = useLocalSearchParams<{ vAction?: string; vValue?: string }>();
  const didVoiceRef = React.useRef(false);

  useFocusEffect(useCallback(() => {
    loadFitness().then((loaded) => {
      // Voice: "log weight 70" / "add water" / "पानी" → ?vAction=add&vValue=…
      const a = typeof vAction === 'string' ? vAction.toLowerCase() : '';
      const text = typeof vValue === 'string' ? vValue.trim().toLowerCase() : '';
      const now = new Date().toISOString();
      if (!didVoiceRef.current && a === 'add' && text) {
        if (/water|पानी|paani/.test(text)) {
          didVoiceRef.current = true;
          const next = { ...loaded, water: [{ id: Date.now().toString(), ml: 250, date: now }, ...loaded.water] };
          setDoc(next); saveFitness(next); showToast('Water added', 'Fitness'); return;
        }
        const m = text.match(/\d[\d.]*/);
        const kg = m ? parseFloat(m[0]) : 0;
        if (kg > 0 && kg <= 400) {
          didVoiceRef.current = true;
          const next = { ...loaded, weights: [{ id: Date.now().toString(), kg, date: now }, ...loaded.weights] };
          setDoc(next); saveFitness(next); showToast(`${kg.toFixed(1)} kg logged`, 'Saved'); return;
        }
      }
      setDoc(loaded);
    });
  }, [vAction, vValue]));

  const update = (next: FitnessDoc) => { setDoc(next); saveFitness(next); };

  const removeItem = (label: string, apply: () => FitnessDoc) => {
    void confirmAction({
      title: `Delete ${label}?`,
      message: undefined,
      confirmLabel: 'Delete',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      update(apply());
    });
  };

  const AddBtn = (tab === 'meals' || tab === 'workouts') ? (
    <HeaderAddButton
      onPress={() => (tab === 'meals' ? setShowAddMeal(true) : setShowAddWorkout(true))}
      label={tab === 'meals' ? 'Add meal' : 'Add workout'}
    />
  ) : null;

  // Settings gear + add button — in the header so they're always reachable
  // (the calorie-card pencil can sit under the floating agent overlay).
  const HeaderActions = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <HeaderActionButton icon={GearSix} label={ttx("Fitness settings")} onPress={() => setShowGoals(true)} />
      {AddBtn}
    </View>
  );

  if (!doc) return <MiniAppShell title={ttx("Fitness")}><View /></MiniAppShell>;

  const totals = todayMealTotals(doc.meals);
  const calPct = Math.min(100, Math.round((totals.calories / doc.goals.calories) * 100));
  // Targets are shown only once the person has set them; before that they are guesses from a default body.
  const goalsSet = goalsAreSet(doc, { goals: DEFAULT_GOALS, settings: DEFAULT_SETTINGS });
  const waterToday = todayWaterMl(doc.water);

  const addWater = (ml: number) => {
    update({ ...doc, water: [{ id: Date.now().toString(), ml, date: new Date().toISOString() }, ...doc.water] });
  };
  const undoWater = () => {
    const idx = doc.water.findIndex(w => isSameDay(w.date));
    if (idx < 0) return;
    update({ ...doc, water: doc.water.filter((_, i) => i !== idx) });
  };
  const weekWorkouts = doc.workouts.filter(w => Date.now() - new Date(w.date).getTime() < 7 * 86400000);
  const weekCount = thisWeekWorkoutCount(doc.workouts);
  const streak = weeklyStreak(doc.workouts, doc.goals.workoutsPerWeek);

  const saveLoggedWorkout = (w: Workout) => {
    const prs = detectPRs(doc.workouts, w);
    update({ ...doc, workouts: [w, ...doc.workouts] });
    showToast(prs.length ? `🏆 ${prs.length} new PR${prs.length === 1 ? '' : 's'}!` : `${w.title} saved`, 'Saved');
  };
  const sortedWeights = [...doc.weights].sort((a, b) => b.date.localeCompare(a.date));
  const latestWeight = sortedWeights[0];
  const firstWeight = sortedWeights[sortedWeights.length - 1];
  const delta = latestWeight && firstWeight ? latestWeight.kg - firstWeight.kg : 0;

  const sortedMeasures = [...doc.measurements].sort((a, b) => b.date.localeCompare(a.date));
  const latestMeasure = sortedMeasures[0];
  const prevMeasure = sortedMeasures[1];
  const liftMap = liftHistory(doc.workouts);
  const lifts = [...liftMap.values()].slice(0, 8);
  const weekly = weeklySummaries(doc, 4);
  const volumeSeries = weeklyVolumeSeries(doc.workouts, 8);
  const hasVolume = volumeSeries.some(p => p.volume > 0);
  const monthly = monthlySummaries(doc, 2);
  const libraryList = EXERCISE_CATALOG.filter(e =>
    (libGroup === 'All' || e.muscle === libGroup) &&
    (!libQuery.trim() || e.name.toLowerCase().includes(libQuery.trim().toLowerCase())),
  );

  const logWeight = () => {
    const kg = num(weightInput);
    if (kg <= 0 || kg > 400) { showToast('Enter a valid weight', 'Required'); return; }
    update({ ...doc, weights: [{ id: Date.now().toString(), kg, date: new Date().toISOString() }, ...doc.weights] });
    setWeightInput('');
    showToast(`${kg.toFixed(1)} kg logged`, 'Saved');
  };

  return (
    <MiniAppShell title={ttx("Fitness")} headerRight={HeaderActions}>
      {/* Tabs */}
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', padding: 4 }} style={{ marginBottom: 16 }}>
        {TABS.map(t => (
          <Pressable
            key={t.key}
            onPress={() => setTab(t.key)}
            style={{ flex: 1 }}
            accessibilityRole="tab"
            accessibilityLabel={t.label}
            accessibilityState={{ selected: tab === t.key }}
          >
            <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: tab === t.key ? colors.accent : 'transparent' }}>
              <Text style={{ color: tab === t.key ? colors.bgPure : colors.textMuted, fontWeight: '700', fontSize: 12.5 }}>{t.label}</Text>
            </View>
          </Pressable>
        ))}
      </GlassPanel>

      {/* ── Meals ── */}
      {tab === 'meals' && (
        <>
          <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 20 }} style={{ marginBottom: 14 }} elevated>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>{ttx("Today")}</Text>
                <Text style={{ color: colors.text, fontSize: 38, ...font.displayBlack, letterSpacing: -1 }}>
                  {Math.round(totals.calories)}
                  <Text style={{ color: colors.textMuted, fontSize: 17 }}>{goalsSet ? ` / ${doc.goals.calories} ` : ' '}{ttx("kcal")}</Text>
                </Text>
                {!goalsSet && (
                  <Pressable onPress={() => setShowGoals(true)} accessibilityRole="button" accessibilityLabel={ttx("Set your daily goal")} hitSlop={8} style={{ paddingVertical: 4, alignSelf: 'flex-start' }}>
                    <Text style={{ color: colors.accent, fontSize: 13.5, fontWeight: '700' }}>{ttx("Set your daily goal")}</Text>
                  </Pressable>
                )}
              </View>
              <AnimatedPressable onPress={() => setShowGoals(true)} scaleValue={0.9} haptic="light" hitSlop={10} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.surfaceHover }} accessibilityRole="button" accessibilityLabel={ttx("Fitness settings")}>
                <PencilSimple color={colors.textSecondary} size={ICON_SIZE.sm} />
              </AnimatedPressable>
            </View>
            {goalsSet && <View style={{ height: 8, backgroundColor: colors.surfaceHover, borderRadius: 4, overflow: 'hidden', marginTop: 12 }}>
              <View style={{ height: '100%', width: `${calPct}%`, backgroundColor: totals.calories > doc.goals.calories ? colors.danger : colors.accent, borderRadius: 4 }} />
            </View>}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              {[
                { label: 'Protein', value: `${Math.round(totals.protein)}g`, sub: goalsSet ? `of ${doc.goals.protein}g` : '' },
                { label: 'Carbs', value: `${Math.round(totals.carbs)}g`, sub: goalsSet ? `of ${doc.goals.carbs}g` : '' },
                { label: 'Fat', value: `${Math.round(totals.fat)}g`, sub: goalsSet ? `of ${doc.goals.fat}g` : '' },
              ].map(m => (
                <View key={m.label} style={{ flex: 1, backgroundColor: colors.accentMuted, borderRadius: radius.card, padding: 12, borderWidth: 1, borderColor: colors.accentMuted }}>
                  <Text style={{ color: colors.accent, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.5 }}>{m.label.toUpperCase()}</Text>
                  <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', marginTop: 3 }}>{m.value}</Text>
                  {m.sub ? <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{m.sub}</Text> : null}
                </View>
              ))}
            </View>
          </GlassPanel>

          {/* Water */}
          <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 18 }} style={{ marginBottom: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Drop color={colors.accent} size={26} weight="fill" />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ color: colors.text, fontSize: 17, fontWeight: '800' }}>
                  {waterToday >= 1000 ? `${(waterToday / 1000).toFixed(1)} L` : `${waterToday} ml`}
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>  {ttx("of")} {(doc.goals.waterMl / 1000).toFixed(1)} L</Text>
                </Text>
                <View style={{ height: 6, backgroundColor: colors.surfaceHover, borderRadius: 3, overflow: 'hidden', marginTop: 7 }}>
                  <View style={{ height: '100%', width: `${Math.min(100, Math.round((waterToday / doc.goals.waterMl) * 100))}%`, backgroundColor: colors.accent, borderRadius: 3 }} />
                </View>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
              {[{ label: '+250 ml', ml: 250 }, { label: '+500 ml', ml: 500 }, { label: '+1 L', ml: 1000 }].map(opt => (
                <AnimatedPressable key={opt.ml} onPress={() => addWater(opt.ml)} scaleValue={0.94} haptic="light" style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={`Add ${opt.label} of water`}>
                  <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: colors.accentMuted, borderWidth: 1, borderColor: colors.accentMuted }}>
                    <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 12.5 }} numberOfLines={1}>{opt.label}</Text>
                  </View>
                </AnimatedPressable>
              ))}
              {waterToday > 0 && (
                <AnimatedPressable onPress={undoWater} scaleValue={0.94} haptic="light" accessibilityRole="button" accessibilityLabel={ttx("Undo last water entry")}>
                  <View style={{ paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.md, alignItems: 'center', backgroundColor: colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
                    <Text style={{ color: colors.textMuted, fontWeight: '700', fontSize: 12.5 }}>{ttx("Undo")}</Text>
                  </View>
                </AnimatedPressable>
              )}
            </View>
          </GlassPanel>

          {totals.meals.length === 0 && (
            <MiniEmptyState
              accent={colors.accent}
              icon={<ForkKnife color={colors.textMuted} size={ICON_SIZE.hero} weight="duotone" />}
              title={ttx("Nothing logged today")}
              subtitle={ttx("Log a meal to see today's calories and protein.")}
              actionLabel={ttx("Log your first meal")}
              onAction={() => setShowAddMeal(true)}
            />
          )}

          {MEAL_KINDS.map(k => {
            const meals = totals.meals.filter(m => m.kind === k.kind);
            if (meals.length === 0) return null;
            return (
              <View key={k.kind} style={{ marginBottom: 14 }}>
                <Text style={[font.eyebrow, { color: colors.textMuted, marginBottom: 8 }]}>{k.label}</Text>
                {meals.map((m, i) => (
                  <Animated.View key={m.id} entering={FadeInDown.delay(i * 40).duration(220)} style={{ marginBottom: 8 }}>
                    <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700' }}>{m.name}</Text>
                        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }}>
                          P {Math.round(m.protein)}{ttx("g · C")} {Math.round(m.carbs)}{ttx("g · F")} {Math.round(m.fat)}g
                        </Text>
                      </View>
                      <Text style={{ color: colors.accent, fontSize: fontSizes.body, fontWeight: '800' }}>{Math.round(m.calories)} {ttx("kcal")}</Text>
                      <AnimatedPressable onPress={() => removeItem('meal', () => ({ ...doc, meals: doc.meals.filter(x => x.id !== m.id) }))} scaleValue={0.85} haptic="light" accessibilityRole="button" accessibilityLabel={`Delete ${m.name}`}>
                        <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
                      </AnimatedPressable>
                    </GlassPanel>
                  </Animated.View>
                ))}
              </View>
            );
          })}
        </>
      )}

      {/* ── Workouts ── */}
      {tab === 'workouts' && (
        <>
          {/* Weekly goal + streak */}
          <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 20 }} style={{ marginBottom: 14 }} elevated>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>{ttx("This week")}</Text>
                <Text style={{ color: colors.text, fontSize: 38, ...font.displayBlack, letterSpacing: -1 }}>
                  {weekCount}
                  <Text style={{ color: colors.textMuted, fontSize: 17 }}> {ttx("of")} {doc.goals.workoutsPerWeek} {ttx("workouts")}</Text>
                </Text>
              </View>
              <Barbell color={colors.accent} size={40} weight="fill" />
            </View>
            <View style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
              {Array.from({ length: doc.goals.workoutsPerWeek }).map((_, i) => (
                <View key={i} style={{
                  flex: 1, height: 8, borderRadius: 4,
                  backgroundColor: i < weekCount ? colors.accent : (colors.surfaceHover),
                }} />
              ))}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 }}>
              <Fire color={streak > 0 ? colors.warning : colors.textMuted} size={ICON_SIZE.xs} weight={streak > 0 ? 'fill' : 'regular'} />
              <Text style={{ color: streak > 0 ? colors.warning : colors.textMuted, fontSize: fontSizes.small, fontWeight: '700', flex: 1 }}>
                {streak > 0 ? `${streak}-week streak` : 'Hit your goal to start a streak'}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>
                {Math.round(weekWorkouts.reduce((s, w) => s + workoutVolume(w), 0)).toLocaleString()} {ttx("kg this week")}
              </Text>
            </View>
          </GlassPanel>

          {/* Routines — the follow-along entry point */}
          <View style={{ flexDirection: 'row', alignItems: 'baseline', marginBottom: 10 }}>
            <Text style={[font.eyebrow, { color: colors.textMuted, flex: 1 }]}>
              {ttx("Routines")}
            </Text>
            <Pressable onPress={() => setRoutineEditor('new')} hitSlop={10}>
              <Text style={{ color: colors.accent, fontSize: fontSizes.small, ...font.bodySemibold }}>{ttx("+ New routine")}</Text>
            </Pressable>
          </View>
          {doc.routines.length === 0 ? (
            <Text style={{ color: colors.textMuted, fontSize: 13.5, lineHeight: 20, marginBottom: 16 }}>
              {ttx("Save the workouts you repeat. Then start one with a tap and follow along set by set, rest timer included.")}
            </Text>
          ) : (
            <View style={{ marginBottom: 16, gap: 10 }}>
              {doc.routines.map(r => (
                <GlassPanel key={r.id} variant="medium" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 }}>
                  <Pressable
                    onPress={() => setRoutineEditor(r)}
                    onLongPress={() => removeItem('routine', () => ({ ...doc, routines: doc.routines.filter(x => x.id !== r.id) }))}
                    style={{ flex: 1 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit routine ${r.title}`}
                    accessibilityHint={ttx("Double tap to edit, long press to delete")}
                  >
                    <Text style={{ color: colors.text, fontSize: 15.5, fontWeight: '800' }}>{r.title}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }} numberOfLines={1}>
                      {r.exercises.length} {ttx("exercise")}{r.exercises.length === 1 ? '' : 's'} · {r.exercises.map(e => e.name).join(', ')}
                    </Text>
                  </Pressable>
                  <AnimatedPressable
                    onPress={() => setActiveRoutine(r)}
                    scaleValue={0.9} haptic="medium"
                    accessibilityRole="button" accessibilityLabel={`Start routine ${r.title}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.accent, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10 }}
                  >
                    <Play color={colors.bgPure} size={ICON_SIZE.xs} weight="fill" />
                    <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: fontSizes.small }}>{ttx("Start")}</Text>
                  </AnimatedPressable>
                </GlassPanel>
              ))}
            </View>
          )}

          {doc.workouts.length > 0 && (
            <Text style={[font.eyebrow, { color: colors.textMuted, marginBottom: 10 }]}>
              {ttx("History")}
            </Text>
          )}

          {doc.workouts.length === 0 && (
            <MiniEmptyState
              accent={colors.accent}
              icon={<Barbell color={colors.textMuted} size={ICON_SIZE.hero} weight="duotone" />}
              title={ttx("No workouts logged")}
              subtitle={ttx("Log a session to track volume, streaks, PRs, and consistency.")}
              actionLabel={ttx("Log your first workout")}
              onAction={() => setShowAddWorkout(true)}
            />
          )}

          {doc.workouts.map((w, i) => (
            <Animated.View key={w.id} entering={FadeInDown.delay(Math.min(i, 6) * 40).duration(220)} style={{ marginBottom: 10 }}>
              <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '800' }}>{w.title}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }}>
                      {new Date(w.date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                      {isSameDay(w.date) ? ' · Today' : ''}
                    </Text>
                  </View>
                  <Text style={{ color: colors.accent, fontSize: fontSizes.label, fontWeight: '800' }}>
                    {workoutVolume(w) <= 0 && workoutDurationSec(w) > 0
                      ? formatDuration(workoutDurationSec(w))
                      : `${Math.round(workoutVolume(w)).toLocaleString()} ${ttx("kg")}`}
                  </Text>
                  <AnimatedPressable onPress={() => removeItem('workout', () => ({ ...doc, workouts: doc.workouts.filter(x => x.id !== w.id) }))} scaleValue={0.85} haptic="light" style={{ marginLeft: 12 }} accessibilityRole="button" accessibilityLabel={`Delete workout ${w.title}`}>
                    <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
                  </AnimatedPressable>
                </View>
                {w.exercises.map((e, j) => (
                  <View key={j} style={{ flexDirection: 'row', paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.glassBorder }}>
                    <Text style={{ color: colors.text, fontSize: 13.5, flex: 1 }}>{e.name}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontVariant: ['tabular-nums'] }}>
                      {describeSets(e)}
                    </Text>
                  </View>
                ))}
              </GlassPanel>
            </Animated.View>
          ))}
        </>
      )}

      {/* ── Progress ── */}
      {tab === 'progress' && (
        <>
          <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 20 }} style={{ marginBottom: 14 }} elevated>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>{ttx("Body weight")}</Text>
                <Text style={{ color: colors.text, fontSize: 38, ...font.displayBlack, letterSpacing: -1 }}>
                  {latestWeight ? latestWeight.kg.toFixed(1) : '-'}
                  <Text style={{ color: colors.textMuted, fontSize: 17 }}> {ttx("kg")}</Text>
                </Text>
                {sortedWeights.length > 1 && (
                  <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700', marginTop: 2 }}>
                    {delta > 0 ? '+' : ''}{delta.toFixed(1)} {ttx("kg since")} {new Date(firstWeight.date).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </Text>
                )}
              </View>
            </View>
            {sortedWeights.length > 1 && (
              <View style={{ marginTop: 16 }}>
                <WeightChart entries={doc.weights} colors={colors} />
              </View>
            )}
          </GlassPanel>

          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10 }} style={{ marginBottom: 16 }}>
            <TextInput
              value={weightInput} onChangeText={setWeightInput} placeholder={ttx("Today's weight (kg)")}
              placeholderTextColor={colors.textMuted} keyboardType="decimal-pad"
              style={{ flex: 1, color: colors.text, fontSize: 15, paddingHorizontal: 8, paddingVertical: 8 }}
            />
            <AnimatedPressable onPress={logWeight} scaleValue={0.92} haptic="medium" style={{ backgroundColor: colors.accent, borderRadius: radius.md, paddingHorizontal: 18, paddingVertical: 10 }}>
              <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: fontSizes.label }}>{ttx("Log")}</Text>
            </AnimatedPressable>
          </GlassPanel>

          {recentWeights(sortedWeights, showAllWeights).rows.map(w => (
            <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
              <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700', flex: 1 }}>{w.kg.toFixed(1)} {ttx("kg")}</Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, marginRight: 14 }}>
                {new Date(w.date).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
              </Text>
              <AnimatedPressable onPress={() => removeItem('entry', () => ({ ...doc, weights: doc.weights.filter(x => x.id !== w.id) }))} scaleValue={0.85} haptic="light" accessibilityRole="button" accessibilityLabel={`Delete weight entry ${w.kg.toFixed(1)} kg`}>
                <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
              </AnimatedPressable>
            </View>
          ))}
          {recentWeights(sortedWeights, showAllWeights).hidden > 0 || (showAllWeights && sortedWeights.length > 3) ? (
            <Pressable
              onPress={() => setShowAllWeights(v => !v)}
              accessibilityRole="button"
              hitSlop={8}
              style={{ paddingVertical: 12, alignItems: 'center' }}
            >
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13.5 }}>
                {showAllWeights ? ttx("Show fewer") : `${ttx("Show all")} ${sortedWeights.length} ${ttx("entries")}`}
              </Text>
            </Pressable>
          ) : null}
          {sortedWeights.length === 0 && (
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, textAlign: 'center', paddingVertical: 24 }}>
              {ttx("Log your weight to start the trend line.")}
            </Text>
          )}

          {/* Body measurements: closed by default; the header says when it was last logged. */}
          <CollapsibleSection
            title={ttx("Measurements")}
            summary={latestMeasure ? `${ttx("Last logged")} ${new Date(latestMeasure.date).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ttx("Not logged yet")}
            open={!!openSections.measure}
            onToggle={() => toggleSection('measure')}
            action={
              <AnimatedPressable onPress={() => setShowMeasure(true)} scaleValue={0.9} haptic="light" style={{ backgroundColor: colors.accentMuted, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 7 }}>
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 12.5 }}>{ttx("+ Log")}</Text>
            </AnimatedPressable>
            }
          >
          {latestMeasure ? (
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', flexWrap: 'wrap', padding: 14 }} style={{ marginBottom: 8 }}>
              {MEASUREMENT_FIELDS.map(f => {
                const cur = latestMeasure[f.key];
                if (!cur) return null;
                const prev = prevMeasure?.[f.key];
                const d = prev ? cur - prev : 0;
                return (
                  <View key={f.key} style={{ width: '33%', paddingVertical: 8 }}>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.5 }}>{f.label.toUpperCase()}</Text>
                    <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', marginTop: 2 }}>{cur} <Text style={{ fontSize: fontSizes.meta, color: colors.textMuted }}>{ttx("cm")}</Text></Text>
                    {prev && d !== 0 ? (
                      <Text style={{ color: d < 0 ? colors.success : colors.warning, fontSize: 11.5, fontWeight: '700' }}>{d > 0 ? '+' : ''}{d.toFixed(1)}</Text>
                    ) : null}
                  </View>
                );
              })}
            </GlassPanel>
          ) : (
            <Text style={{ color: colors.textMuted, fontSize: 13.5, marginBottom: 8 }}>
              {ttx("Track chest, waist, hips, arms and thighs over time.")}
            </Text>
          )}
          </CollapsibleSection>

          {/* Training volume per week */}
          {hasVolume && (
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16 }} style={{ marginBottom: 14 }}>
              <Text style={[font.eyebrow, { color: colors.textMuted, marginBottom: 10 }]}>{ttx("Volume per week")}</Text>
              <VolumeBars series={volumeSeries} colors={colors} />
              <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 8 }}>
                {volumeSeries[volumeSeries.length - 1].volume.toLocaleString()} {ttx("kg this week")} · {volumeSeries[volumeSeries.length - 1].workouts} {ttx("workouts")}
              </Text>
            </GlassPanel>
          )}

          {/* Lift progress */}
          {lifts.length > 0 && (
            <CollapsibleSection
              title={ttx("Lifts")}
              summary={`${lifts.length} ${lifts.length === 1 ? ttx("exercise") : ttx("exercises")}`}
              open={!!openSections.lifts}
              onToggle={() => toggleSection('lifts')}
            >
              <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ paddingHorizontal: 16, paddingVertical: 4 }} style={{ marginBottom: 8 }}>
                {lifts.map(({ name, points }, i) => {
                  const [latest, prev] = points;
                  const cur1rm = est1RM(latest.weight, latest.reps);
                  const prev1rm = prev ? est1RM(prev.weight, prev.reps) : null;
                  const up = prev1rm != null && cur1rm > prev1rm + 0.1;
                  const down = prev1rm != null && cur1rm < prev1rm - 0.1;
                  const isOpen = openLift === name;
                  const trend = [...points].reverse().slice(-12).map(p => est1RM(p.weight, p.reps));
                  return (
                    <View key={name} style={{ borderBottomWidth: i < lifts.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: colors.glassBorder }}>
                    <Pressable onPress={() => setOpenLift(isOpen ? null : name)} accessibilityRole="button" accessibilityState={{ expanded: isOpen }} accessibilityLabel={`${name} chart`} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 10 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text, fontSize: 14.5, fontWeight: '700' }}>{name}</Text>
                        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 1 }}>
                          {latest.sets} × {latest.reps} @ {latest.weight} {ttx("kg · est 1RM")} {Math.round(cur1rm)} {ttx("kg")}
                        </Text>
                      </View>
                      <Sparkline values={trend} color={up ? colors.success : down ? colors.warning : colors.accent} muted={colors.textMuted} />
                      {up ? <TrendUp color={colors.success} size={18} weight="bold" /> : null}
                      {down ? <TrendUp color={colors.warning} size={18} weight="bold" style={{ transform: [{ scaleY: -1 }] }} /> : null}
                      {!up && !down ? <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>{points.length}×</Text> : null}
                    </Pressable>
                    {isOpen ? <LiftChart points={points} colors={colors} /> : null}
                    </View>
                  );
                })}
              </GlassPanel>
            </CollapsibleSection>
          )}

          {/* Weekly + monthly logs, closed by default */}
          <CollapsibleSection
            title={ttx("Weekly & monthly log")}
            summary={`${weekCount} ${weekCount === 1 ? ttx("workout") : ttx("workouts")} ${ttx("this week")}`}
            open={!!openSections.logs}
            onToggle={() => toggleSection('logs')}
          >
          <Text style={[font.eyebrow, { color: colors.textMuted, marginBottom: 8 }]}>{ttx("Weekly")}</Text>
          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ paddingHorizontal: 16, paddingVertical: 4 }} style={{ marginBottom: 8 }}>
            {weekly.map((wk, i) => (
              <View key={wk.label} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: i < weekly.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: colors.glassBorder }}>
                <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '700', flex: 1 }}>{wk.label}</Text>
                <Text style={{ color: colors.textMuted, fontSize: 12.5, fontVariant: ['tabular-nums'] }}>
                  {wk.workouts} {ttx("workout")}{wk.workouts === 1 ? '' : 's'} · {wk.volume.toLocaleString()} {ttx("kg")}
                  {wk.avgCalories ? ` · ${wk.avgCalories} kcal/day` : ''}
                  {wk.waterPct ? ` · ${wk.waterPct}% water` : ''}
                </Text>
              </View>
            ))}
          </GlassPanel>

          <Text style={[font.eyebrow, { color: colors.textMuted, marginTop: 14, marginBottom: 8 }]}>{ttx("Monthly")}</Text>
          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ paddingHorizontal: 16, paddingVertical: 4 }}>
            {monthly.map((mo, i) => (
              <View key={mo.label} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: i < monthly.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: colors.glassBorder }}>
                <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '700', flex: 1 }}>{mo.label}</Text>
                <Text style={{ color: colors.textMuted, fontSize: 12.5, fontVariant: ['tabular-nums'] }}>
                  {mo.workouts} {ttx("workout")}{mo.workouts === 1 ? '' : 's'} · {mo.volume.toLocaleString()} {ttx("kg")}
                  {mo.avgCalories ? ` · ${mo.avgCalories} kcal/day` : ''}
                </Text>
              </View>
            ))}
          </GlassPanel>
          </CollapsibleSection>
        </>
      )}

      {/* ── Library ── */}
      {tab === 'library' && (
        <>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, lineHeight: 19, marginBottom: 12 }}>
            {EXERCISE_CATALOG.length} {ttx("exercises. Tap one for form cues. Featured moves animate.")}
          </Text>

          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 }} style={{ marginBottom: 10 }}>
            <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.sm} />
            <TextInput
              value={libQuery} onChangeText={setLibQuery}
              placeholder={ttx("Search exercises")}
              placeholderTextColor={colors.textMuted}
              style={{ flex: 1, color: colors.text, fontSize: 14.5, paddingHorizontal: 10, paddingVertical: 11 }}
            />
            {libQuery ? <Pressable onPress={() => setLibQuery('')} hitSlop={8}><X color={colors.textMuted} size={ICON_SIZE.xs} /></Pressable> : null}
          </GlassPanel>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 14 }}>
            {(['All', ...MUSCLE_GROUPS] as const).map(g => (
              <Pressable key={g} onPress={() => setLibGroup(g)}>
                <View style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.full, backgroundColor: libGroup === g ? colors.accent : (colors.surfaceHover), borderWidth: StyleSheet.hairlineWidth, borderColor: libGroup === g ? 'transparent' : colors.glassBorder }}>
                  <Text style={{ color: libGroup === g ? colors.bgPure : colors.text, fontWeight: '700', fontSize: 12.5 }}>{g}</Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>

          {libraryList.map(item => {
            const open = expanded === item.id;
            const demo = item.demoId ? EXERCISES.find(e => e.id === item.demoId) : undefined;
            const history = liftMap.get(item.name.toLowerCase());
            const latest = history?.points[0];
            return (
              <View key={item.id} style={{ marginBottom: 8 }}>
                <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 14 }} style={open ? { borderColor: colors.accentMuted } : undefined}>
                  <Pressable onPress={() => setExpanded(open ? null : item.id)}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700' }}>{item.name}</Text>
                        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 1 }}>
                          {item.muscle} · {item.equipment}
                          {latest ? ` · last ${latest.weight} kg × ${latest.reps}` : ''}
                        </Text>
                      </View>
                      {demo ? <Text style={{ color: colors.accent, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.6, marginRight: 8 }}>{ttx("DEMO")}</Text> : null}
                      {open ? <CaretUp color={colors.accent} size={ICON_SIZE.sm} weight="bold" /> : <CaretDown color={colors.textMuted} size={ICON_SIZE.sm} />}
                    </View>
                  </Pressable>
                  {open && (
                    <View style={{ marginTop: 12 }}>
                      {demo ? (
                        <>
                          <View style={{ alignItems: 'center', backgroundColor: colors.accentMuted, borderRadius: radius.card, paddingVertical: 8 }}>
                            <ExerciseDemo exercise={demo} color={colors.accent} muted={colors.textMuted} />
                          </View>
                          <View style={{ marginTop: 12, gap: 7 }}>
                            {demo.cues.map((cue, j) => (
                              <View key={j} style={{ flexDirection: 'row', gap: 8 }}>
                                <Text style={{ color: colors.accent, fontSize: fontSizes.small, fontWeight: '800' }}>{j + 1}</Text>
                                <Text style={{ color: colors.text, fontSize: 13.5, lineHeight: 19, flex: 1 }}>{cue}</Text>
                              </View>
                            ))}
                          </View>
                        </>
                      ) : null}
                      {history ? (
                        <View style={{ marginTop: demo ? 12 : 0 }}>
                          <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 }}>{ttx("YOUR HISTORY")}</Text>
                          {history.points.slice(0, 5).map((p, j) => (
                            <View key={j} style={{ flexDirection: 'row', paddingVertical: 5 }}>
                              <Text style={{ color: colors.textMuted, fontSize: 12.5, width: 74 }}>
                                {new Date(p.date).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                              </Text>
                              <Text style={{ color: colors.text, fontSize: 12.5, fontVariant: ['tabular-nums'] }}>
                                {p.sets} × {p.reps} @ {p.weight} {ttx("kg · est 1RM")} {Math.round(est1RM(p.weight, p.reps))} {ttx("kg")}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : (
                        !demo ? (
                          <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>
                            {ttx("Log it from the Workouts tab to start tracking sets, reps and weight.")}
                          </Text>
                        ) : null
                      )}
                    </View>
                  )}
                </GlassPanel>
              </View>
            );
          })}
          {libraryList.length === 0 && (
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, textAlign: 'center', paddingVertical: 24 }}>{ttx("No exercises match.")}</Text>
          )}
        </>
      )}

      {/* Echo actions sit after the content, not between a summary and the list it summarises.
          Hidden until something is logged: sharing "0 kcal, 0 workouts" is noise. */}
      {(totals.calories > 0 || weekCount > 0 || streak > 0) && <EdgeFeaturePanel
        appName="Fitness"
        accent={colors.accent}
        headline={ttx("Fitness that turns into momentum")}
        caption={ttx("Share progress, compare consistency, and convert training data into better next steps.")}
        metrics={[
          { label: 'Calories', value: `${Math.round(totals.calories)}` },
          { label: 'Workouts', value: `${weekCount}/${doc.goals.workoutsPerWeek}` },
          { label: 'Streak', value: `${streak}` },
        ]}
        prompt="Review my meals, workouts, and progress, then give me the next realistic adjustment for this week."
        shareText={`Fitness progress: ${Math.round(totals.calories)}/${doc.goals.calories} kcal today, ${weekCount}/${doc.goals.workoutsPerWeek} workouts this week, ${streak} week streak.`}
        publishTitle="Fitness progress"
        publishBody={`Today I logged ${Math.round(totals.calories)} kcal and ${Math.round(totals.protein)}g protein. This week I completed ${weekCount} of ${doc.goals.workoutsPerWeek} workouts with a ${streak}-week streak.`}
      />}

      {showAddMeal && (
        <AddMealModal
          customFoods={doc.customFoods}
          recentMeals={doc.meals}
          favoriteIds={doc.favoriteFoodIds}
          onToggleFavorite={id => update({ ...doc, favoriteFoodIds: doc.favoriteFoodIds.includes(id) ? doc.favoriteFoodIds.filter(x => x !== id) : [id, ...doc.favoriteFoodIds] })}
          onAdd={m => { update({ ...doc, meals: [m, ...doc.meals] }); showToast(`${m.name} logged`, 'Saved'); }}
          onSaveFood={f => update({ ...doc, customFoods: [f, ...doc.customFoods.filter(x => x.name.toLowerCase() !== f.name.toLowerCase())] })}
          onClose={() => setShowAddMeal(false)}
        />
      )}
      {showAddWorkout && (
        <AddWorkoutModal
          onAdd={saveLoggedWorkout}
          // The live session is its own full-screen modal: iOS drops one opened while this sheet is still closing.
          onStartLive={r => setTimeout(() => setActiveRoutine(r), ACTION_AFTER_CLOSE_MS)}
          onClose={() => setShowAddWorkout(false)}
        />
      )}
      {routineEditor !== null && (
        <AddWorkoutModal
          mode="routine"
          initial={routineEditor === 'new' ? null : routineEditor}
          onSaveRoutine={r => {
            const exists = doc.routines.some(x => x.id === r.id);
            update({ ...doc, routines: exists ? doc.routines.map(x => x.id === r.id ? r : x) : [r, ...doc.routines] });
            showToast(`${r.title} saved`, 'Saved');
          }}
          onClose={() => setRoutineEditor(null)}
        />
      )}
      {activeRoutine && (
        <WorkoutSession
          routine={activeRoutine}
          history={doc.workouts}
          onFinish={(w, prs) => {
            update({ ...doc, workouts: [w, ...doc.workouts] });
            setActiveRoutine(null);
            showToast(prs.length ? `🏆 ${prs.length} new PR${prs.length === 1 ? '' : 's'}!` : `${w.title} saved`, 'Saved');
          }}
          onClose={() => setActiveRoutine(null)}
        />
      )}
      {showGoals && <SettingsModal doc={doc} weightKg={sortedWeights[0]?.kg ?? 0} onSave={(settings, goals) => { update({ ...doc, settings, goals }); syncFitnessReminders(settings); showToast('Settings saved', 'Saved'); }} onClose={() => setShowGoals(false)} />}
      {showMeasure && <MeasurementModal latest={latestMeasure} onAdd={m => { update({ ...doc, measurements: [m, ...doc.measurements] }); showToast('Measurements logged', 'Saved'); }} onClose={() => setShowMeasure(false)} />}
    </MiniAppShell>
  );
}
