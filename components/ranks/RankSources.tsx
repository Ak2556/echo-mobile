import React from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { rankSources, type MyRank } from '../../lib/retention/ranks';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { useRevealWidth } from './useRankMotion';

const COMPACT_TEXT_SCALE = 1.2;

/**
 * Where your points came from: one bar split by source, then a row per source that has given you anything,
 * with the actions that counted and the points they were worth. It says what the old table's bare right-hand
 * numbers meant (43 posts at 10 points each is 430), and which source is carrying you.
 */
export function RankSources({ breakdown }: { breakdown: MyRank['breakdown'] }) {
  const { colors, font, fontSizes } = useTheme();
  const { total, sources } = rankSources(breakdown);
  const sweep = useRevealWidth(1, 150);
  if (total === 0) return null;

  const top = sources[0];
  const headline = ttx('Biggest source: {source} · {pct}%')
    .replace('{source}', ttx(top.label))
    .replace('{pct}', String(Math.round(top.share * 100)));

  return (
    <View>
      <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.caption }]} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>
        {ttx('Where your points come from')}
      </Text>
      <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 2 }} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>{headline}</Text>

      <View style={{ height: 12, borderRadius: 6, overflow: 'hidden', marginTop: 10 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Animated.View style={[{ flexDirection: 'row', height: '100%', gap: 2 }, sweep]}>
          {sources.map(s => <View key={s.key} style={{ flex: s.share, backgroundColor: s.color }} />)}
        </Animated.View>
      </View>

      <View style={{ marginTop: 10, gap: 6 }}>
        {sources.map(s => (
          <View
            key={s.key}
            accessible
            accessibilityLabel={ttx('{source}: {points} points').replace('{source}', ttx(s.label)).replace('{points}', s.points.toLocaleString())}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
          >
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: s.color }} />
            <Text style={{ flex: 1, color: colors.textSecondary, fontSize: fontSizes.caption }} maxFontSizeMultiplier={COMPACT_TEXT_SCALE} numberOfLines={1}>{ttx(s.label)}</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>{`${s.count.toLocaleString()} × ${s.rate}`}</Text>
            <Text style={[font.bodySemibold, { minWidth: 38, textAlign: 'right', color: colors.text, fontSize: fontSizes.caption }]} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>{s.points.toLocaleString()}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
