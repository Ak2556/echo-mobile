import React from 'react';
import { Text, View } from 'react-native';
import { Flame } from 'phosphor-react-native';
import { STREAK_WEEK, streakWeek } from '../../lib/retention/ranks';
import { ICON_SIZE } from '../../lib/ui/icons';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';

const COMPACT_TEXT_SCALE = 1.2;

/**
 * Your streak as a week of days, the days you have kept lit and the ones still to come. It replaces the lone
 * "N day streak" line the profile used to show, and hides itself the same way: with no streak there is nothing
 * to light.
 */
export function StreakWeek({ streakDays }: { streakDays: number }) {
  const { colors, font, fontSizes, radius } = useTheme();
  const week = streakWeek(streakDays);
  if (!week) return null;

  const title = `${week.days} ${ttx('day streak')}`;
  const caption = ttx('Back tomorrow for day {n}').replace('{n}', String(week.tomorrow));

  return (
    <View accessible accessibilityLabel={`${title}. ${caption}`}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.caption }]} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>{title}</Text>
        <Text style={{ flexShrink: 1, color: colors.textMuted, fontSize: fontSizes.caption, textAlign: 'right' }} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>{caption}</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {Array.from({ length: STREAK_WEEK }, (_, i) => {
          const lit = i < week.lit;
          return (
            <View
              key={i}
              style={{ flex: 1, height: 28, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: lit ? `${colors.warning}26` : colors.surfaceHover }}
            >
              {lit ? <Flame color={colors.warning} size={ICON_SIZE.sm} weight="fill" /> : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}
