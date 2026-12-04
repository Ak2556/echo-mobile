import React from 'react';
import { View, Text } from 'react-native';
import { ArrowDown, ArrowUp, Minus } from 'phosphor-react-native';
import { AnimatedPressable } from '../ui/AnimatedPressable';
import { useTheme } from '../../lib/ui/theme';
import { ICON_SIZE } from '../../lib/ui/icons';
import { ttx } from '../../lib/i18n/i18n';
import { formatCount, formatPercent, type Change } from '../../lib/insights/insights';

/** How a number moved, in words a screen reader can say as well as a sighted reader can see. */
export function describeChange(change: Change | null, locale?: string): { visible: string; spoken: string } | null {
  if (!change) return null;
  const against = ttx('compared with the previous period');
  switch (change.kind) {
    case 'up':
    case 'down': {
      const word = change.kind === 'up' ? ttx('Up') : ttx('Down');
      // Against a tiny base a percentage swings wildly (1 to 3 is "200%"), so say how many instead.
      if (change.small) {
        const n = formatCount(change.by, locale);
        return { visible: `${change.kind === 'up' ? '+' : '−'}${n}`, spoken: `${word} ${n} ${against}` };
      }
      const pct = formatPercent(change.percent / 100, locale);
      return { visible: pct, spoken: `${word} ${pct} ${against}` };
    }
    case 'new':
      return { visible: ttx('New'), spoken: `${ttx('New')}, ${against}` };
    default:
      return { visible: ttx('No change'), spoken: `${ttx('No change')} ${against}` };
  }
}

interface StatTileProps {
  label: string;
  value: number;
  change: Change | null;
  icon: React.ReactNode;
  /** The metric the chart is showing. Tapping a tile charts it. */
  selected: boolean;
  onPress: () => void;
  locale?: string;
  isRTL?: boolean;
  /** Spans the row. */
  wide?: boolean;
}

export function StatTile({ label, value, change, icon, selected, onPress, locale, isRTL, wide }: StatTileProps) {
  const { colors, radius, fontSizes, font } = useTheme();
  const delta = describeChange(change, locale);
  const tone = change?.kind === 'up' ? colors.success : change?.kind === 'down' ? colors.danger : colors.textMuted;
  const Arrow = change?.kind === 'up' ? ArrowUp : change?.kind === 'down' ? ArrowDown : Minus;
  const align = { textAlign: isRTL ? ('right' as const) : ('left' as const), writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };

  return (
    <AnimatedPressable
      onPress={onPress}
      haptic="light"
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}${delta ? `. ${delta.spoken}` : ''}`}
      accessibilityHint={ttx('Shows this on the chart')}
      accessibilityState={{ selected }}
      aria-selected={selected}
      style={{
        width: wide ? '100%' : '48.5%',
        minHeight: 96,
        padding: 14,
        borderRadius: radius.lg,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? colors.accent : colors.border,
        backgroundColor: selected ? colors.accentMuted : colors.surface,
      }}
    >
      <View style={{ flexDirection: isRTL ? 'row-reverse' : 'row', alignItems: 'center', gap: 6 }}>
        {icon}
        <Text numberOfLines={1} style={[{ color: colors.textSecondary, fontSize: fontSizes.label, flexShrink: 1 }, align]}>
          {label}
        </Text>
      </View>
      <Text
        style={[font.display, { color: colors.text, fontSize: 28, marginTop: 6 }, align]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {formatCount(value, locale)}
      </Text>
      {delta ? (
        <View
          style={{ flexDirection: isRTL ? 'row-reverse' : 'row', alignItems: 'center', gap: 4, marginTop: 2 }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Arrow color={tone} size={ICON_SIZE.xs} weight="bold" />
          <Text style={{ color: tone, fontSize: fontSizes.small }}>{delta.visible}</Text>
        </View>
      ) : null}
    </AnimatedPressable>
  );
}
