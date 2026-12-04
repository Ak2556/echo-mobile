import React from 'react';
import { View, Text } from 'react-native';
import { ArrowsClockwise, ChatCircle, Eye, Heart } from 'phosphor-react-native';
import { AnimatedPressable } from '../ui/AnimatedPressable';
import { useTheme } from '../../lib/ui/theme';
import { ICON_SIZE } from '../../lib/ui/icons';
import { ttx } from '../../lib/i18n/i18n';
import { echoLabel, formatCount, formatDay, type InsightEcho } from '../../lib/insights/insights';

interface TopEchoRowProps {
  echo: InsightEcho;
  rank: number;
  onPress: () => void;
  locale?: string;
  isRTL?: boolean;
}

/** What to call an echo that has no text of its own. */
function fallbackName(postType: string): string {
  if (postType === 'photo') return ttx('Photo echo');
  if (postType === 'video') return ttx('Video echo');
  return ttx('Untitled echo');
}

/** One ranked echo with its numbers for the period; tapping opens it. */
export function TopEchoRow({ echo, rank, onPress, locale, isRTL }: TopEchoRowProps) {
  const { colors, radius, fontSizes, font } = useTheme();
  const name = echoLabel(echo) || fallbackName(echo.postType);
  const posted = echo.createdAt ? formatDay(echo.createdAt.slice(0, 10), locale) : '';
  const row = isRTL ? ('row-reverse' as const) : ('row' as const);
  const align = { textAlign: isRTL ? ('right' as const) : ('left' as const), writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };

  const stats = [
    { key: 'views', label: ttx('Views'), value: echo.views, Icon: Eye },
    { key: 'likes', label: ttx('Likes'), value: echo.likes, Icon: Heart },
    { key: 'comments', label: ttx('Comments'), value: echo.comments, Icon: ChatCircle },
    { key: 'reposts', label: ttx('Re-echoes'), value: echo.reposts, Icon: ArrowsClockwise },
  ];

  return (
    <AnimatedPressable
      onPress={onPress}
      haptic="light"
      accessibilityRole="button"
      accessibilityLabel={`${rank}. ${name}. ${stats.map(s => `${s.label} ${s.value}`).join(', ')}`}
      accessibilityHint={ttx('Opens this echo')}
      style={{
        flexDirection: row,
        alignItems: 'center',
        gap: 12,
        padding: 14,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View
        style={{ width: 28, height: 28, borderRadius: radius.full, backgroundColor: colors.accentMuted, alignItems: 'center', justifyContent: 'center' }}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Text style={[font.display, { color: colors.accent, fontSize: fontSizes.small }]}>{rank}</Text>
      </View>
      <View style={{ flex: 1 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text numberOfLines={2} style={[{ color: colors.text, fontSize: fontSizes.label, lineHeight: 20 }, align]}>
          {name}
        </Text>
        <View style={{ flexDirection: row, flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4, marginTop: 6 }}>
          {stats.map(({ key, value, Icon }) => (
            <View key={key} style={{ flexDirection: row, alignItems: 'center', gap: 4 }}>
              <Icon color={colors.textMuted} size={ICON_SIZE.xs} />
              <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small }}>{formatCount(value, locale)}</Text>
            </View>
          ))}
          {posted ? <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{posted}</Text> : null}
        </View>
      </View>
    </AnimatedPressable>
  );
}
