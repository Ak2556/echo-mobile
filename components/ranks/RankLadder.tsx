import React from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { RANK_TIERS, ladderProgress, rankProgress, type RankTier } from '../../lib/retention/ranks';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { useRevealWidth } from './useRankMotion';

const LABEL_SCALE = 1.2;

/**
 * The six tiers as a path, with you on it. The track runs from the first mark to the last, so reaching a tier
 * puts you on its node and the bar can never look empty right after a rank-up (see LADDER_MIN_STEP). Marks that
 * are behind you are filled in their own colour, the one you are on is larger, the next is dashed.
 */
export function RankLadder({ points }: { points: number }) {
  const { colors, font, fontSizes } = useTheme();
  const { level, steps, fill } = ladderProgress(points);
  const { current, next, toGo } = rankProgress(points);
  const fillStyle = useRevealWidth(fill);
  const edge = 100 / (2 * (steps + 1)); // each node sits in the middle of an equal column

  const top = RANK_TIERS[RANK_TIERS.length - 1].min;
  const label = next
    ? ttx('Rank progress: {tier}, tier {n} of {total}. {toGo} points to {next}.')
        .replace('{tier}', ttx(current.name))
        .replace('{n}', String(level + 1))
        .replace('{total}', String(RANK_TIERS.length))
        .replace('{toGo}', toGo.toLocaleString())
        .replace('{next}', ttx(next.name))
    : ttx('Rank progress: {tier}, the top tier.').replace('{tier}', ttx(current.name));

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      aria-valuemin={0}
      aria-valuemax={top}
      aria-valuenow={Math.min(points, top)}
    >
      <View style={{ height: 28, justifyContent: 'center' }}>
        <View
          style={{ position: 'absolute', left: `${edge}%`, right: `${edge}%`, height: 4, borderRadius: 2, backgroundColor: colors.surfaceHover, overflow: 'hidden' }}
        >
          <Animated.View style={[{ height: '100%', borderRadius: 2, backgroundColor: current.color }, fillStyle]} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {RANK_TIERS.map(tier => (
            <View key={tier.level} style={{ flex: 1, alignItems: 'center' }}>
              <Node tier={tier} level={level} />
            </View>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', marginTop: 4 }}>
        {RANK_TIERS.map(tier => (
          <View key={tier.level} style={{ flex: 1, alignItems: 'center' }}>
            {tier.level === level ? (
              <Text numberOfLines={1} maxFontSizeMultiplier={LABEL_SCALE} style={[font.bodySemibold, { width: 80, textAlign: 'center', color: colors.text, fontSize: fontSizes.caption }]}>
                {ttx('You')}
              </Text>
            ) : next && tier.level === next.level ? (
              <Text numberOfLines={1} maxFontSizeMultiplier={LABEL_SCALE} style={{ width: 80, textAlign: 'center', color: colors.textMuted, fontSize: fontSizes.caption }}>
                {ttx(next.name)}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

function Node({ tier, level }: { tier: RankTier; level: number }) {
  const { colors } = useTheme();
  if (tier.level < level) {
    return <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: tier.color, borderWidth: 2, borderColor: colors.surface }} />;
  }
  if (tier.level === level) {
    return <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: tier.color, borderWidth: 4, borderColor: `${tier.color}38` }} />;
  }
  if (tier.level === level + 1) {
    return <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: colors.surface, borderWidth: 2, borderStyle: 'dashed', borderColor: tier.color }} />;
  }
  return <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.border }} />;
}
