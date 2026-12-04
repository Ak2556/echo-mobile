import React from 'react';
import { View, Text } from 'react-native';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { formatCount, formatDay, seriesFor, trendFacts, type InsightDay, type InsightMetric } from '../../lib/insights/insights';

const BAR_AREA = 112;

interface TrendChartProps {
  daily: InsightDay[];
  metric: InsightMetric;
  /** "Views per day", already translated. */
  title: string;
  /** The period's total, for a number whose days do not add up to it (people reached). */
  total?: number;
  locale?: string;
  isRTL?: boolean;
}

/**
 * One bar per day, drawn from plain Views so it adds no native module and follows the theme.
 *
 * The bars are decoration for a screen reader. The chart is announced as one image whose label
 * carries the same facts the caption under it shows: the total, the busiest day and the range.
 */
export function TrendChart({ daily, metric, title, total, locale, isRTL }: TrendChartProps) {
  const { colors, fontSizes, font } = useTheme();
  const values = seriesFor(daily, metric);
  const facts = trendFacts(daily, metric, total);
  const max = facts.peak?.value ?? 0;
  const first = daily[0]?.day;
  const last = daily[daily.length - 1]?.day;
  const range = first && last ? `${formatDay(first, locale)} – ${formatDay(last, locale)}` : '';

  // Thin bars for 90 days, comfortable ones for 7.
  const gap = values.length > 45 ? 1 : values.length > 14 ? 2 : 6;

  const peakText = facts.peak ? `${ttx('Peak')}: ${formatCount(facts.peak.value, locale)} · ${formatDay(facts.peak.day, locale)}` : '';
  const summary = facts.peak
    ? `${title}, ${range}. ${ttx('Total')} ${facts.total}. ${peakText}.`
    : `${title}, ${range}. ${ttx('No activity in this period')}.`;
  const align = { textAlign: isRTL ? ('right' as const) : ('left' as const), writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const row = isRTL ? ('row-reverse' as const) : ('row' as const);

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={summary}>
      <View style={{ flexDirection: row, justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
        <Text style={[font.display, { color: colors.text, fontSize: fontSizes.body }, align]}>{title}</Text>
        {max > 0 ? <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{formatCount(max, locale)}</Text> : null}
      </View>

      <View style={{ height: BAR_AREA, flexDirection: row, alignItems: 'flex-end' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {values.map((v, i) => (
          <View key={daily[i]?.day ?? i} style={{ flex: 1, marginHorizontal: gap / 2, justifyContent: 'flex-end', height: BAR_AREA }}>
            <View
              style={{
                height: v > 0 && max > 0 ? Math.max(3, Math.round((v / max) * BAR_AREA)) : 2,
                borderRadius: 2,
                backgroundColor: v > 0 ? colors.accent : colors.border,
              }}
            />
          </View>
        ))}
      </View>

      <View style={{ flexDirection: row, justifyContent: 'space-between', marginTop: 8 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{first ? formatDay(first, locale) : ''}</Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{last ? formatDay(last, locale) : ''}</Text>
      </View>

      <Text style={[{ color: colors.textSecondary, fontSize: fontSizes.small, marginTop: 10 }, align]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {facts.peak ? `${ttx('Total')}: ${formatCount(facts.total, locale)} · ${peakText}` : ttx('No activity in this period')}
      </Text>
    </View>
  );
}
