import { getCurrencySymbol } from '../../lib/mini-apps/currency';
import { ICON_SIZE } from '../../lib/ui/icons';
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Platform, Pressable, TextInput, NativeSyntheticEvent, NativeScrollEvent, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import Animated, { Extrapolation, FadeIn, FadeInDown, interpolate, useAnimatedProps, useAnimatedReaction, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { Pulse, Target, MagnifyingGlass, CaretRight } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { useTracking } from '../../lib/ui/tracking';
import { noteScroll } from '../../lib/ui/scrollActivity';
import { getTodayProductivity, LocalSearchResult, searchLocalProductivity, TodayProductivity } from '../../lib/core/localSearch';
import { formatMoney } from '../../lib/mini-apps/expenses';
import { MOTION } from '../../lib/ui/motion';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { TabHeader } from '../../components/ui/TabHeader';
import { SearchBar } from '../../components/feed/SearchBar';
import { TARGET_CATEGORIES, getTargetCategory } from '../../lib/retention/targetCategories';
import { useAppStore } from '../../store/useAppStore';
import { MINI_APP_CATALOG, FLAGSHIP_MINI_APPS, isFlagshipMiniApp, type MiniAppCatalogItem } from '../../lib/mini-apps/miniAppCatalog';
import { resolveMiniAppId } from '../../lib/mini-apps/miniAppIntegration';
import { getRecentTools, recordToolOpen } from '../../lib/mini-apps/miniAppRecents';
import { MiniAppIcon } from '../../components/mini-apps/MiniAppIcon';
import { useI18n, ttx } from '../../lib/i18n/i18n';
import { WARM, STAT } from '../../lib/ui/fixedColors';

const GAP = 12;
const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);

type ToolLane = 'all' | 'master' | 'plan' | 'focus' | 'money' | 'health' | 'capture' | 'utility';

const TOOL_LANES: { id: ToolLane; label: string; apps?: string[] }[] = [
  { id: 'all', label: 'All' },
  { id: 'master', label: 'Master', apps: ['learn', 'notes', 'pomodoro', 'tasks'] },
  { id: 'plan', label: 'Plan', apps: ['learn', 'tasks', 'planner', 'notes', 'habits'] },
  { id: 'focus', label: 'Focus', apps: ['pomodoro', 'learn', 'tasks', 'habits', 'notes'] },
  { id: 'money', label: 'Money', apps: ['expenses', 'shopping-list', 'calculator', 'notes'] },
  { id: 'health', label: 'Health', apps: ['fitness', 'habits', 'planner', 'notes'] },
  { id: 'capture', label: 'Capture', apps: ['notes', 'voice-memo', 'studio', 'editor', 'markdown', 'tasks'] },
  { id: 'utility', label: 'Utility', apps: ['calculator', 'world-clock', 'marketplace'] },
];

type MiniApp = MiniAppCatalogItem;
const APPS: MiniApp[] = MINI_APP_CATALOG.filter(a => 
  ['tasks', 'habits', 'notes', 'expenses', 'planner', 'shopping-list', 'pomodoro', 'learn', 'fitness', 'studio', 'editor', 'marketplace'].includes(a.id)
);

/** Eyebrow section label — quiet, letterspaced, the app's editorial voice. */
function Eyebrow({ children, trailing }: { children: React.ReactNode; trailing?: React.ReactNode }) {
  const tracking = useTracking();
  const { colors, font, fontSizes } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
      <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, ...font.bodySemibold, letterSpacing: tracking(1.4), textTransform: 'uppercase', flex: 1 }}>
        {children}
      </Text>
      {trailing}
    </View>
  );
}

function AppCard({ app, index, width, onOpen }: { app: MiniApp; index: number; width: number; onOpen: (app: MiniApp) => void }) {
  const { colors, font } = useTheme();
  const { t } = useI18n();
  // Clean app-grid tile: one big icon + its name. Uniform by construction (every
  // tile is icon + a single-line label), so the grid stays perfectly even.
  // Two columns of 100pt icons read as a phone home screen blown up, with each
  // label nearly touching the icon under it (iPhone, 2026-11-27). Three columns
  // at about 64pt, with room between rows.
  const iconSize = Math.min(72, Math.max(50, Math.round(width * 0.5)));
  return (
    <Animated.View
      entering={FadeInDown.delay(Math.min(index, 10) * 20).duration(220).damping(MOTION.cardEntrance.damping).stiffness(MOTION.cardEntrance.stiffness).mass(MOTION.cardEntrance.mass)}
      style={{ width, alignItems: 'center' }}
    >
      <Pressable
        onPress={() => onOpen(app)}
        accessibilityRole="button"
        accessibilityLabel={`${t('common.open')} ${ttx(app.name)}`}
        style={{ width: '100%' }}
      >
        {/* Layout on an inner View: a style *function* on a Pressable drops its
            padding in Release, which is why the rows had no space between them. */}
        {({ pressed }) => (
          <View style={{ width: '100%', alignItems: 'center', gap: 8, paddingTop: 6, paddingBottom: 14, transform: [{ scale: pressed ? 0.92 : 1 }] }}>
            <MiniAppIcon id={app.id} color={app.color} size={iconSize} />
            <Text
              style={{ alignSelf: 'stretch', color: colors.text, fontSize: 13.5, ...font.bodyMedium, textAlign: 'center', lineHeight: 18 }}
              numberOfLines={1}
            >
              {ttx(app.name)}
            </Text>
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

/** Compact tool chip for the "Jump back in" recents row. */
function RecentChip({ app, onOpen }: { app: MiniApp; onOpen: (app: MiniApp) => void }) {
  const { colors, font, radius } = useTheme();
  return (
    <Pressable
      onPress={() => onOpen(app)}
      accessibilityRole="button"
      accessibilityLabel={ttx('Open {name}').replace('{name}', ttx(app.name))}
      style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.95 : 1 }] })}
    >
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 9,
        paddingLeft: 7, paddingRight: 14,
        height: 46, borderRadius: radius.full,
        backgroundColor: colors.surface,
        borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
      }}>
        <MiniAppIcon id={app.id} color={app.color} size={32} />
        <Text style={{ color: colors.text, fontSize: 13.5, ...font.bodySemibold }} numberOfLines={1}>
          {ttx(app.name)}
        </Text>
      </View>
    </Pressable>
  );
}

/** Compact live stat chip for the condensed "Today" strip. */
function StatChip({ value, label, sub, color, onPress }: {
  value: string; label: string; sub: string; color: string; onPress: () => void;
}) {
  const { colors, font, fontSizes } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.96 : 1 }] })}>
      <View style={{ width: 138, minHeight: 96, borderRadius: 20, padding: 14, overflow: 'hidden' }}>
        <LinearGradient colors={[`${color}22`, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <Text style={{ color: colors.text, fontSize: 24, ...font.displayBlack, letterSpacing: -0.5 }} numberOfLines={1}>{value}</Text>
        <Text style={{ color: colors.text, ...font.bodySemibold, fontSize: fontSizes.small, marginTop: 5 }} numberOfLines={1}>{label}</Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 1 }} numberOfLines={1}>{sub}</Text>
      </View>
    </Pressable>
  );
}

function SmartStartCard({ primary, targetApps, targetLabel, onOpen }: {
  primary?: MiniApp;
  targetApps: MiniApp[];
  targetLabel: string;
  onOpen: (app: MiniApp) => void;
}) {
  const tracking = useTracking();
  const { colors, font, radius, fontSizes } = useTheme();
  const accent = primary?.color ?? colors.accent;

  return (
    <View style={{ borderRadius: 22, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
      <LinearGradient colors={[`${accent}26`, `${colors.accent}0C`, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <View style={{ padding: 16, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 13 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: colors.textMuted, fontSize: 11.5, ...font.bodyBold, letterSpacing: tracking(1.2), textTransform: 'uppercase' }}>
              {ttx("Smart start")}
            </Text>
            <Text style={{ color: colors.text, fontSize: fontSizes.title, lineHeight: 25, ...font.displayBlack, marginTop: 3 }} numberOfLines={1}>
              {primary ? ttx('Continue {name}').replace('{name}', ttx(primary.name)) : ttx('Tools for {target}').replace('{target}', targetLabel)}
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: 12.5, lineHeight: 17, marginTop: 2 }} numberOfLines={2}>
              {primary ? ttx('EchoX remembers where you left off.') : ttx('A short path based on your current target.')}
            </Text>
          </View>
          {primary ? (
            <Pressable onPress={() => onOpen(primary)} accessibilityRole="button" accessibilityLabel={ttx('Continue {name}').replace('{name}', ttx(primary.name))} style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.95 : 1 }] })}>
              <MiniAppIcon id={primary.id} color={primary.color} size={52} />
            </Pressable>
          ) : (
            <View style={{ width: 52, height: 52, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.accent}1F` }}>
              <Target color={colors.accent} size={25} weight="bold" />
            </View>
          )}
        </View>
        {targetApps.length > 0 && (
          // Wrapped, not a sideways scroll: inside the card's padding a scrolling
          // row was cut mid-chip at the card edge ("N…", iPhone, 2026-11-27).
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {targetApps.slice(0, 4).map(app => (
              <Pressable key={app.id} onPress={() => onOpen(app)} accessibilityRole="button" accessibilityLabel={ttx('Open {name}').replace('{name}', ttx(app.name))}>
                <View style={{ height: 38, borderRadius: radius.full, paddingLeft: 6, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
                  <MiniAppIcon id={app.id} color={app.color} size={28} />
                  <Text style={{ color: colors.text, fontSize: 12.5, ...font.bodySemibold }}>{ttx(app.name)}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

export default function AppsScreen() {
  const { colors, reduceAnimations, font, radius, fontSizes } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const layout = useResponsiveLayout();
  const targetCategory = useAppStore(s => s.targetCategory);
  const targetOutcome = useAppStore(s => s.targetOutcome);
  const setTargetCategory = useAppStore(s => s.setTargetCategory);
  const setTargetOutcome = useAppStore(s => s.setTargetOutcome);
  const { width: windowWidth } = useWindowDimensions();
  const [dashboard, setDashboard] = useState<TodayProductivity | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LocalSearchResult[]>([]);
  const [lane, setLane] = useState<ToolLane>('all');

  const useBlur = Platform.OS === 'ios' && !reduceAnimations;
  const tint = colors.isDark ? 'dark' : 'extraLight';

  // Tall enough for both lines the header actually draws. At 70 the sticky
  // header clipped "12 connected essentials" through the middle, because the
  // container sets overflow:'hidden' while its content needs roughly 83pt: 10
  // top padding, a 34pt Fraunces title that lays out near 44, 2 of margin, a
  // 14pt subtitle near 19, and 8 of bottom padding. The desktop title is 40pt,
  // so it needs correspondingly more.
  const HEADER_HEIGHT = insets.top + (layout.isPhone ? 88 : 98);
  const PAD = layout.gutter;
  const contentMaxWidth = Math.min(windowWidth, layout.isDesktop ? 980 : layout.wideMaxWidth);
  const columns = layout.isDesktop ? 6 : layout.isTablet ? 4 : 3;
  const cardWidth = Math.floor((contentMaxWidth - PAD * 2 - GAP * (columns - 1)) / columns);

  const scrollY = useSharedValue(0);
  const blurIntensity = useSharedValue(0);
  const overlayOpacity = useSharedValue(useBlur ? 0.28 : 0.97);
  const borderOpacity = useSharedValue(0);
  const headerBgStyle = useAnimatedStyle(() => ({ opacity: overlayOpacity.value }));
  const headerBorderStyle = useAnimatedStyle(() => ({ opacity: borderOpacity.value }));
  const blurAnimatedProps = useAnimatedProps(() => ({ intensity: blurIntensity.value }));

  useAnimatedReaction(
    () => interpolate(scrollY.value, [0, 80], [0, 72], Extrapolation.CLAMP),
    target => { blurIntensity.value = reduceAnimations ? target : withSpring(target, MOTION.settle); },
  );
  useAnimatedReaction(
    () => interpolate(scrollY.value, [0, 80], [useBlur ? 0.28 : 0.97, 0.96], Extrapolation.CLAMP),
    target => { overlayOpacity.value = reduceAnimations ? target : withSpring(target, MOTION.settle); },
  );
  useAnimatedReaction(
    () => interpolate(scrollY.value, [12, 80], [0, 1], Extrapolation.CLAMP),
    target => { borderOpacity.value = reduceAnimations ? target : withSpring(target, MOTION.settle); },
  );
  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.value = event.nativeEvent.contentOffset.y;
    noteScroll();
  }, [scrollY]);

  const appById = useMemo(() => new Map<string, MiniApp>(APPS.map(app => [app.id, app])), []);
  const selectedTarget = useMemo(() => getTargetCategory(targetCategory), [targetCategory]);

  const openTool = useCallback((app: MiniApp) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    void recordToolOpen(app.id);
    router.push(app.route);
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      getTodayProductivity().then(setDashboard).catch(() => setDashboard(null));
      getRecentTools().then(setRecents).catch(() => setRecents([]));
    }, []),
  );

  const runSearch = (text: string) => {
    setQuery(text);
    if (!text.trim()) { setResults([]); return; }
    searchLocalProductivity(text, 6).then(setResults).catch(() => setResults([]));
  };

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;

  const toolMatches = useMemo(() => searching
    ? APPS.filter(a => {
        const alias = resolveMiniAppId(q);
        return a.name.toLowerCase().includes(q)
          || a.description.toLowerCase().includes(q)
          || a.promise.toLowerCase().includes(q)
          || a.suite.toLowerCase().includes(q)
          || a.highlights.some(h => h.toLowerCase().includes(q))
          || a.replaces.some(r => r.toLowerCase().includes(q))
          || alias === a.id;
      })
    : [], [q, searching]);

  const laneApps = useMemo(() => {
    if (lane === 'all') {
      // Flagship (core daily-loop) apps pinned + highlighted first, in their
      // canonical order; everything else follows ordered by this user's own
      // usage (most-recently-opened first), then catalog order as a fallback.
      const flagship = FLAGSHIP_MINI_APPS
        .map(id => appById.get(id))
        .filter((a): a is MiniApp => Boolean(a));
      const recencyIndex = new Map(recents.map((id, i) => [id, i]));
      const rest = APPS
        .filter(a => !isFlagshipMiniApp(a.id))
        .sort((a, b) => (recencyIndex.get(a.id) ?? Infinity) - (recencyIndex.get(b.id) ?? Infinity));
      return [...flagship, ...rest];
    }
    const def = TOOL_LANES.find(l => l.id === lane);
    if (!def?.apps) return APPS;
    return def.apps.map(id => appById.get(id)).filter((a): a is MiniApp => Boolean(a));
  }, [lane, appById, recents]);

  const recentApps = useMemo(
    () => recents.map(id => appById.get(id)).filter((a): a is MiniApp => Boolean(a)).slice(0, 6),
    [recents, appById],
  );
  const primaryApp = recentApps[0];
  const targetApps = useMemo(
    () => selectedTarget.apps
      .map(id => appById.get(id))
      .filter((a): a is MiniApp => a !== undefined && a.id !== primaryApp?.id),
    [selectedTarget.apps, appById, primaryApp?.id],
  );
  // "Jump back in" leaves out what the Smart start card above already offers.
  // Shown in both, Fitness, Pomodoro and Habits sat twice within a screen.
  const jumpBackApps = useMemo(() => {
    const shown = new Set([primaryApp?.id, ...targetApps.slice(0, 4).map(a => a.id)]);
    return recentApps.filter(a => !shown.has(a.id));
  }, [recentApps, targetApps, primaryApp?.id]);

  const renderGrid = (list: MiniApp[]) => {
    const grid: MiniApp[][] = [];
    for (let i = 0; i < list.length; i += columns) grid.push(list.slice(i, i + columns));
    return grid.map((row, ri) => (
      <View key={ri} style={{ flexDirection: 'row', gap: GAP }}>
        {row.map((app, ci) => <AppCard key={app.id} app={app} width={cardWidth} index={ri * columns + ci} onOpen={openTool} />)}
        {Array.from({ length: columns - row.length }).map((_, i) => <View key={`sp-${i}`} style={{ width: cardWidth }} />)}
      </View>
    ));
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{ width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center', paddingTop: HEADER_HEIGHT, paddingHorizontal: PAD, paddingBottom: Math.max(PAD, layout.bottomChromePadding), gap: 18 }}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Unified search: tools and your content in one box, the same field Explore uses. */}
        <SearchBar value={query} onChangeText={runSearch} placeholder={ttx("Search tools, notes, habits…")} />

        {searching ? (
          /* ── Search results ── */
          <Animated.View entering={FadeIn.duration(160)} style={{ gap: 18 }}>
            {toolMatches.length > 0 && (
              <View style={{ gap: GAP }}>
                <Eyebrow>{ttx("Tools")}</Eyebrow>
                {renderGrid(toolMatches)}
              </View>
            )}
            {results.length > 0 && (
              <View>
                <Eyebrow>{ttx("In your content")}</Eyebrow>
                {results.map((r, i) => (
                  <Pressable key={`${r.app}-${r.id}`} onPress={() => router.push(r.route as Href)}>
                    <View style={{ paddingVertical: 11, borderBottomWidth: i < results.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: colors.border }}>
                      <Text style={{ color: colors.text, ...font.bodySemibold, fontSize: fontSizes.label }} numberOfLines={1}>{r.title}</Text>
                      <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }} numberOfLines={1}>{r.app} · {r.subtitle}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            )}
            {toolMatches.length === 0 && results.length === 0 && (
              <View style={{ alignItems: 'center', paddingVertical: 40, gap: 8 }}>
                <MagnifyingGlass color={colors.glassBorder} size={34} weight="duotone" />
                <Text style={{ color: colors.text, fontSize: 15, ...font.bodySemibold }}>{ttx("No matches")}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, textAlign: 'center' }}>{ttx("Try a tool name, or a note, habit, or expense term.")}</Text>
              </View>
            )}
          </Animated.View>
        ) : (
          /* ── Browse ── */
          <>
            <SmartStartCard
              primary={primaryApp}
              targetApps={targetApps}
              targetLabel={selectedTarget.label}
              onOpen={openTool}
            />

            {/* Category lanes */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -PAD, paddingHorizontal: PAD }}>
              {TOOL_LANES.map(l => {
                const active = lane === l.id;
                return (
                  <Pressable key={l.id} onPress={() => { void Haptics.selectionAsync(); setLane(l.id); }} accessibilityRole="button" accessibilityState={{ selected: active }}>
                    <View style={{
                      height: 36, borderRadius: radius.full, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center',
                      backgroundColor: active ? colors.accent : colors.surface,
                      borderWidth: StyleSheet.hairlineWidth, borderColor: active ? 'transparent' : colors.glassBorder,
                    }}>
                      <Text style={{ color: active ? colors.onAccent : colors.textSecondary, fontSize: 13.5, fontFamily: active ? 'Inter_600SemiBold' : 'Inter_500Medium' }}>{ttx(l.label)}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Jump back in */}
            {lane === 'all' && jumpBackApps.length > 0 && (
              <View>
                <Eyebrow>{ttx("Jump back in")}</Eyebrow>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -PAD, paddingHorizontal: PAD }}>
                  {jumpBackApps.map(app => <RecentChip key={app.id} app={app} onOpen={openTool} />)}
                </ScrollView>
              </View>
            )}

            {/* Tools grid */}
            <View style={{ gap: GAP }}>
              <Eyebrow>{lane === 'all' ? `${ttx('All tools')} · ${APPS.length}` : `${ttx(TOOL_LANES.find(l => l.id === lane)?.label ?? '')} · ${laneApps.length}`}</Eyebrow>
              {renderGrid(laneApps)}
            </View>

            {/* Today — condensed live strip */}
            {dashboard && (
              <View>
                <Eyebrow>{ttx("Today")}</Eyebrow>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: GAP }} style={{ marginHorizontal: -PAD, paddingHorizontal: PAD }}>
                  <StatChip color={STAT.blue} value={`${dashboard.tasks.open}`} label={ttx("Open tasks")} sub={`${dashboard.tasks.dueToday} due today`} onPress={() => router.push('/mini-apps/tasks' as Href)} />
                  <StatChip color={STAT.violet} value={`${dashboard.planner.open}`} label={ttx("Plan open")} sub={`${dashboard.planner.done}/${dashboard.planner.total} done`} onPress={() => router.push('/mini-apps/planner' as Href)} />
                  <StatChip color={STAT.green} value={`${dashboard.shopping.remaining}`} label={ttx("Shopping")} sub={`${dashboard.shopping.checked} checked`} onPress={() => router.push('/mini-apps/shopping-list' as Href)} />
                  <StatChip color={WARM.plum} value={`${getCurrencySymbol(dashboard.expenses.currency)}${formatMoney(Math.abs(dashboard.expenses.balance))}`} label={ttx("Weekly balance")} sub={`${getCurrencySymbol(dashboard.expenses.currency)}${formatMoney(dashboard.expenses.expense)} spent`} onPress={() => router.push('/mini-apps/expenses' as Href)} />
                </ScrollView>
              </View>
            )}

            {/* Target — demoted to a single tappable card */}
            <View>
              <Eyebrow>{ttx("Your target")}</Eyebrow>
              <Pressable onPress={() => router.push('/target-progress' as Href)} style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.98 : 1 }] })}>
                <View style={{ borderRadius: 20, overflow: 'hidden', padding: 16, flexDirection: 'row', alignItems: 'center', gap: 13 }}>
                  <LinearGradient colors={[`${colors.accent}1F`, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
                  <View style={{ width: 44, height: 44, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.accent}15` }}>
                    <Target color={colors.accent} size={22} weight="bold" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: colors.text, ...font.bodySemibold, fontSize: 15 }} numberOfLines={1}>{selectedTarget.label}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: 12.5, lineHeight: 17, marginTop: 1 }} numberOfLines={1}>{targetOutcome.trim() || selectedTarget.outcome}</Text>
                  </View>
                  <CaretRight color={colors.textMuted} size={ICON_SIZE.sm} />
                </View>
              </Pressable>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingTop: 10 }} style={{ marginHorizontal: -PAD, paddingHorizontal: PAD }}>
                {TARGET_CATEGORIES.map(category => {
                  const active = category.id === selectedTarget.id;
                  return (
                    <Pressable key={category.id} onPress={() => setTargetCategory(category.id)} accessibilityRole="button" accessibilityState={{ selected: active }}>
                      <View style={{ height: 32, borderRadius: radius.full, borderWidth: StyleSheet.hairlineWidth, borderColor: active ? colors.accent : colors.border, backgroundColor: active ? `${colors.accent}18` : colors.surface, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ color: active ? colors.accent : colors.textSecondary, ...font.bodyMedium, fontSize: 12.5 }}>{category.label}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <TextInput
                value={targetOutcome}
                onChangeText={setTargetOutcome}
                placeholder={ttx("Name the output you want…")}
                placeholderTextColor={colors.textMuted}
                style={{ color: colors.text, borderRadius: radius.lg, paddingHorizontal: 15, paddingVertical: 12, backgroundColor: colors.surfaceHover, fontSize: 14.5, marginTop: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}
              />
            </View>

            <View style={{ alignItems: 'center', paddingVertical: 12, gap: 6 }}>
              <Pulse color={colors.textMuted} size={22} weight="bold" />
              <Text style={{ color: colors.textMuted, fontSize: 12.5, fontWeight: '500' }}>{ttx("Private · Ready")}</Text>
            </View>
          </>
        )}
      </ScrollView>

      {/* Sticky glass header */}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: HEADER_HEIGHT, overflow: 'hidden', zIndex: 10 }}>
        {useBlur && <AnimatedBlurView animatedProps={blurAnimatedProps} tint={tint} style={StyleSheet.absoluteFill} />}
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, headerBgStyle]} />
        <View style={{ width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center', paddingTop: insets.top + 10, paddingHorizontal: PAD, paddingBottom: 8 }}>
          <TabHeader title={ttx("Tools")} subtitle={`${APPS.length} ${ttx("connected essentials")}`} />
        </View>
        <Animated.View style={[{ position: 'absolute', bottom: 0, left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'transparent' }, headerBorderStyle]} />
      </View>
    </View>
  );
}
