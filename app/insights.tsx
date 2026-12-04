import React, { useCallback, useState } from 'react';
import { View, Text, ScrollView, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { ArrowsClockwise, ChartBar, ChatCircle, Eye, Heart, UserPlus, Users } from 'phosphor-react-native';
import { ResponsiveScreen } from '../components/ui/ResponsiveScreen';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { AnimatedPressable } from '../components/ui/AnimatedPressable';
import { LoadingState } from '../components/common/LoadingState';
import { ErrorState, classifyError } from '../components/common/ErrorState';
import { EmptyState } from '../components/common/EmptyState';
import { StatTile } from '../components/insights/StatTile';
import { TrendChart } from '../components/insights/TrendChart';
import { TopEchoRow } from '../components/insights/TopEchoRow';
import { useMyInsights } from '../hooks/useMyInsights';
import { useTheme } from '../lib/ui/theme';
import { ICON_SIZE } from '../lib/ui/icons';
import { ttx, useI18n } from '../lib/i18n/i18n';
import {
  DEFAULT_INSIGHT_WINDOW,
  INSIGHT_WINDOWS,
  changeFrom,
  engagementRate,
  engagements,
  formatCount,
  formatDay,
  formatPercent,
  type InsightEcho,
  type InsightMetric,
  type InsightWindow,
} from '../lib/insights/insights';

/**
 * Insights: how your own echoes are doing. Totals for 7, 30 or 90 days with the change from the
 * period before, a daily trend for whichever number you tap, an engagement rate, your top echoes
 * and the lifetime counters the feed shows. Counts only: it never says who viewed or liked.
 *
 * Numbers come from get_my_insights (migration 20261204140000), which answers only about the
 * signed-in user and counts other people only. Views come from the event table, not from the feed's
 * view counter, which is not a count anyone can reproduce (see the migration). Expect small numbers:
 * most accounts have a handful of viewers, so the few-views and small-change cases are real ones.
 */

function windowLabel(days: InsightWindow): string {
  return days === 7 ? ttx('7 days') : days === 30 ? ttx('30 days') : ttx('90 days');
}

function windowSpoken(days: InsightWindow): string {
  return days === 7 ? ttx('Last 7 days') : days === 30 ? ttx('Last 30 days') : ttx('Last 90 days');
}

function metricLabel(metric: InsightMetric): string {
  switch (metric) {
    case 'views': return ttx('Views');
    case 'viewers': return ttx('People reached');
    case 'likes': return ttx('Likes');
    case 'comments': return ttx('Comments');
    case 'reposts': return ttx('Re-echoes');
    default: return ttx('New followers');
  }
}

function metricTrendTitle(metric: InsightMetric): string {
  switch (metric) {
    case 'views': return ttx('Views per day');
    case 'viewers': return ttx('People reached per day');
    case 'likes': return ttx('Likes per day');
    case 'comments': return ttx('Comments per day');
    case 'reposts': return ttx('Re-echoes per day');
    default: return ttx('New followers per day');
  }
}

const METRIC_ORDER: readonly InsightMetric[] = ['views', 'viewers', 'likes', 'comments', 'reposts', 'followers'];

/** Under this many views an engagement rate is two or three people's mood, not a trend. */
const FEW_VIEWS = 10;

function InsightsScreen() {
  const router = useRouter();
  const { colors, radius, fontSizes, font, animation } = useTheme();
  const { languageCode, isRTL } = useI18n();
  const [days, setDays] = useState<InsightWindow>(DEFAULT_INSIGHT_WINDOW);
  const [metric, setMetric] = useState<InsightMetric>('views');
  const [pulling, setPulling] = useState(false);
  const { data, error, isLoading, isError, refetch } = useMyInsights(days);

  const row = isRTL ? ('row-reverse' as const) : ('row' as const);
  const align = { textAlign: isRTL ? ('right' as const) : ('left' as const), writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };

  const refresh = useCallback(async () => {
    setPulling(true);
    try {
      await refetch();
    } finally {
      setPulling(false);
    }
  }, [refetch]);

  const openEcho = useCallback((id: string) => router.push({ pathname: '/thread/[id]', params: { id } }), [router]);

  const header = <ScreenHeader title={ttx('Insights')} />;

  // isLoading, not isPending: a query that cannot run (no remote project) stays pending forever.
  if (isLoading && !data) {
    return <ResponsiveScreen>{header}<LoadingState message={ttx('Counting your numbers…')} /></ResponsiveScreen>;
  }

  if (!data) {
    return (
      <ResponsiveScreen>
        {header}
        <ErrorState kind={isError ? classifyError(error) : 'unknown'} onRetry={() => { void refetch(); }} />
      </ResponsiveScreen>
    );
  }

  // A new account has nothing to measure; a quiet week is a different state and still shows the screen.
  if (data.allTime.echoes === 0) {
    return (
      <ResponsiveScreen>
        {header}
        <EmptyState
          icon={<ChartBar color={colors.textMuted} size={ICON_SIZE.hero} />}
          title={ttx('Nothing to measure yet')}
          subtitle={ttx('Post your first echo and its views, likes and new followers will show up here.')}
          actionLabel={ttx('Create an echo')}
          onAction={() => router.push('/create-post')}
        />
      </ResponsiveScreen>
    );
  }

  const { totals, previous, allTime } = data;
  const rate = engagementRate(totals);
  const iconFor = (m: InsightMetric) => {
    const props = { color: colors.textSecondary, size: ICON_SIZE.sm } as const;
    switch (m) {
      case 'views': return <Eye {...props} />;
      case 'viewers': return <Users {...props} />;
      case 'likes': return <Heart {...props} />;
      case 'comments': return <ChatCircle {...props} />;
      case 'reposts': return <ArrowsClockwise {...props} />;
      default: return <UserPlus {...props} />;
    }
  };

  const section = (title: string) => (
    <Text style={[font.display, { color: colors.text, fontSize: fontSizes.body, marginBottom: 10, marginHorizontal: 4 }, align]}>{title}</Text>
  );
  const card = { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, borderWidth: 1, borderColor: colors.border } as const;
  const enter = (i: number) => animation(FadeInUp.delay(i * 50).duration(220));

  const topList = (title: string, list: InsightEcho[], empty: string) => (
    <View style={{ marginBottom: 20 }}>
      {section(title)}
      {list.length === 0 ? (
        <View style={card}>
          <Text style={[{ color: colors.textMuted, fontSize: fontSizes.label }, align]}>{empty}</Text>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          {list.map((e, i) => (
            <TopEchoRow key={e.id} echo={e} rank={i + 1} onPress={() => openEcho(e.id)} locale={languageCode} isRTL={isRTL} />
          ))}
        </View>
      )}
    </View>
  );

  const allTimeRows: { key: string; label: string; value: number }[] = [
    { key: 'echoes', label: ttx('Echoes'), value: allTime.echoes },
    { key: 'likes', label: ttx('Likes'), value: allTime.likes },
    { key: 'comments', label: ttx('Comments'), value: allTime.comments },
    { key: 'reposts', label: ttx('Re-echoes'), value: allTime.reposts },
    { key: 'followers', label: ttx('Followers'), value: allTime.followers },
  ];

  return (
    <ResponsiveScreen>
      {header}
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { void refresh(); }} tintColor={colors.accent} />}
      >
        {/* Period */}
        <Animated.View entering={enter(0)} style={{ marginBottom: 16 }}>
          <View
            accessibilityRole="tablist"
            style={{ flexDirection: row, padding: 4, borderRadius: radius.full, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
          >
            {INSIGHT_WINDOWS.map(d => {
              const selected = d === days;
              return (
                <AnimatedPressable
                  key={d}
                  onPress={() => setDays(d)}
                  haptic="light"
                  accessibilityRole="tab"
                  accessibilityLabel={windowSpoken(d)}
                  accessibilityState={{ selected }}
                  aria-selected={selected}
                  style={{ flex: 1, paddingVertical: 9, borderRadius: radius.full, alignItems: 'center', backgroundColor: selected ? colors.accent : 'transparent' }}
                >
                  <Text style={{ color: selected ? colors.onAccent : colors.textSecondary, fontSize: fontSizes.label, fontWeight: selected ? '700' : '500' }}>
                    {windowLabel(d)}
                  </Text>
                </AnimatedPressable>
              );
            })}
          </View>
          {data.from && data.to ? (
            <Text style={[{ color: colors.textMuted, fontSize: fontSizes.small, marginTop: 8, marginHorizontal: 4 }, align]}>
              {formatDay(data.from, languageCode)} – {formatDay(data.to, languageCode)}
            </Text>
          ) : null}
        </Animated.View>

        {/* Totals: tap one to chart it */}
        <Animated.View entering={enter(1)} style={{ flexDirection: row, flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, marginBottom: 16 }}>
          {METRIC_ORDER.map(m => (
            <StatTile
              key={m}
              label={metricLabel(m)}
              value={totals[m]}
              change={changeFrom(totals[m], previous?.[m])}
              icon={iconFor(m)}
              selected={metric === m}
              onPress={() => setMetric(m)}
              locale={languageCode}
              isRTL={isRTL}
            />
          ))}
        </Animated.View>

        {/* Engagement */}
        <Animated.View entering={enter(2)} style={{ marginBottom: 16 }}>
          <View
            style={card}
            accessible
            accessibilityLabel={`${ttx('Engagement rate')}, ${rate === null ? ttx('Not enough views yet') : formatPercent(rate, languageCode)}. ${ttx('Likes, comments and re-echoes per view')}${rate !== null && totals.views < FEW_VIEWS ? `. ${ttx('Based on very few views, so it can swing a lot.')}` : ''}`}
          >
            <Text style={[{ color: colors.textSecondary, fontSize: fontSizes.label }, align]}>{ttx('Engagement rate')}</Text>
            <Text style={[font.display, { color: colors.text, fontSize: 32, marginTop: 4 }, align]}>
              {rate === null ? '—' : formatPercent(rate, languageCode)}
            </Text>
            <Text style={[{ color: colors.textMuted, fontSize: fontSizes.small, marginTop: 2 }, align]}>
              {rate === null
                ? ttx('Not enough views yet')
                : `${ttx('Likes, comments and re-echoes per view')} · ${formatCount(engagements(totals), languageCode)}`}
            </Text>
            {rate !== null && totals.views < FEW_VIEWS ? (
              <Text style={[{ color: colors.textMuted, fontSize: fontSizes.small, marginTop: 4 }, align]}>
                {ttx('Based on very few views, so it can swing a lot.')}
              </Text>
            ) : null}
          </View>
        </Animated.View>

        {/* Trend */}
        <Animated.View entering={enter(3)} style={{ marginBottom: 20 }}>
          <View style={card}>
            <TrendChart daily={data.daily} metric={metric} title={metricTrendTitle(metric)} total={totals[metric]} locale={languageCode} isRTL={isRTL} />
          </View>
        </Animated.View>

        {/* Top echoes */}
        <Animated.View entering={enter(4)}>
          {topList(ttx('Most viewed'), data.topViewed, ttx('No views in this period yet.'))}
          {topList(ttx('Most engaged'), data.topEngaged, ttx('No likes, comments or re-echoes in this period yet.'))}
        </Animated.View>

        {/* Lifetime: the same counters the feed shows */}
        <Animated.View entering={enter(5)} style={{ marginBottom: 16 }}>
          {section(ttx('All time'))}
          <View style={[card, { flexDirection: row, flexWrap: 'wrap', rowGap: 14 }]}>
            {allTimeRows.map(r => (
              <View key={r.key} style={{ width: '33.33%' }} accessible accessibilityLabel={`${r.label}, ${r.value}`}>
                <Text style={[font.display, { color: colors.text, fontSize: fontSizes.title }, align]}>{formatCount(r.value, languageCode)}</Text>
                <Text style={[{ color: colors.textMuted, fontSize: fontSizes.small }, align]}>{r.label}</Text>
              </View>
            ))}
          </View>
        </Animated.View>

        <Text style={[{ color: colors.textMuted, fontSize: fontSizes.small, lineHeight: 18, marginHorizontal: 4 }, align]}>
          {ttx('Counts only. Insights never show who viewed, liked or followed, and leave out your own opens, hearts and comments. A view is someone else opening an echo for the first time.')}
        </Text>
      </ScrollView>
    </ResponsiveScreen>
  );
}

export default InsightsScreen;
