import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { CaretDown, CaretRight, CaretUp, ChatCircle, Flame, Medal, PencilSimple } from 'phosphor-react-native';
import { RANK_RULES, RANK_TIERS, isActiveThisWeek, rankProgress, rankSources, type RankBreakdownKey } from '../../lib/retention/ranks';
import { useRetention } from '../../lib/retention/retention';
import { openRoute } from '../../lib/routing/openRoute';
import { ICON_SIZE } from '../../lib/ui/icons';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { useMyRank } from '../../hooks/useRanks';
import { RankLadder } from './RankLadder';
import { RankSources } from './RankSources';
import { StreakWeek } from './StreakWeek';
import { useCountUp } from './useRankMotion';

const COMPACT_TEXT_SCALE = 1.2;

/**
 * Your rank on your own profile. Closed it is compact: the tier, the ladder, how far to the next tier and the
 * streak in a line. "Details" opens the streak as a week, where your points came from, the quickest ways to
 * earn more, and every rule. Live, so posting moves the bar at once. It also holds the streak the profile used
 * to show on its own line, and shows just that when there is no rank to show yet.
 */
export function RankCard() {
  const { colors, font, fontSizes, animation } = useTheme();
  const { data } = useMyRank();
  const { streakDays } = useRetention();
  const [details, setDetails] = useState(false);
  const [rules, setRules] = useState(false);
  const shownPoints = useCountUp(data?.points ?? 0);

  if (!data) {
    return streakDays > 0 ? <Card><StreakWeek streakDays={streakDays} /></Card> : null;
  }

  const { current, next, toGo } = rankProgress(data.points);
  const active = isActiveThisWeek(data.lastActiveAt);
  const hasSources = rankSources(data.breakdown).total > 0;
  const pointsLine = (n: number) => `${n.toLocaleString()} ${ttx('points')}${active ? ` · ${ttx('Active this week')}` : ''}`;

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: `${current.color}22`, borderWidth: 2, borderColor: current.color }}>
          <Medal color={current.color} size={ICON_SIZE.md} weight="fill" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.body }]}>{ttx(current.name)}</Text>
          {/* The count runs up on screen; a screen reader is given the final figure. */}
          <Text accessibilityLabel={pointsLine(data.points)} style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>
            {pointsLine(shownPoints)}
          </Text>
        </View>
        <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: `${current.color}22` }}>
          <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.caption }]} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>
            {ttx('Tier {n} of {total}').replace('{n}', String(current.level + 1)).replace('{total}', String(RANK_TIERS.length))}
          </Text>
        </View>
      </View>

      <View style={{ marginTop: 16 }}>
        <RankLadder points={data.points} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8 }}>
        <Text style={{ flexShrink: 1, color: colors.textSecondary, fontSize: fontSizes.caption }}>
          {next ? ttx('{n} points to {tier}').replace('{n}', toGo.toLocaleString()).replace('{tier}', ttx(next.name)) : ttx('Top rank reached')}
        </Text>
        {/* The streak in a line while closed; open, it is the week below. */}
        {streakDays > 0 && !details ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Flame color={colors.warning} size={ICON_SIZE.xs} weight="fill" />
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>
              {`${streakDays} ${ttx('day streak')}`}
            </Text>
          </View>
        ) : null}
      </View>

      <Pressable onPress={() => setDetails(d => !d)} accessibilityRole="button" aria-expanded={details} hitSlop={8}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 12 }}>
          <Text style={[font.bodySemibold, { color: colors.accent, fontSize: fontSizes.caption }]}>{ttx('Details')}</Text>
          {details ? <CaretUp color={colors.accent} size={ICON_SIZE.xs} weight="bold" /> : <CaretDown color={colors.accent} size={ICON_SIZE.xs} weight="bold" />}
        </View>
      </Pressable>

      {details ? (
        <Animated.View entering={animation(FadeIn.duration(180))}>
          {streakDays > 0 ? (
            <>
              <Divider />
              <StreakWeek streakDays={streakDays} />
            </>
          ) : null}

          {hasSources ? (
            <>
              <Divider />
              <RankSources breakdown={data.breakdown} />
            </>
          ) : null}

          {next ? (
            <>
              <Divider />
              <NextMoves />
            </>
          ) : null}

          <Pressable onPress={() => setRules(r => !r)} accessibilityRole="button" aria-expanded={rules} hitSlop={6}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 14 }}>
              <Text style={[font.bodySemibold, { color: colors.accent, fontSize: fontSizes.caption }]}>{ttx('How to earn points')}</Text>
              {rules ? <CaretUp color={colors.accent} size={ICON_SIZE.xs} weight="bold" /> : <CaretDown color={colors.accent} size={ICON_SIZE.xs} weight="bold" />}
            </View>
          </Pressable>
          {rules && (
            <View style={{ marginTop: 8, gap: 6 }}>
              {RANK_RULES.map(rule => (
                <View key={rule.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ flex: 1, color: colors.textSecondary, fontSize: fontSizes.caption }}>{ttx(rule.label)}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{rule.points}</Text>
                  <Text style={[font.bodySemibold, { minWidth: 36, textAlign: 'right', color: colors.text, fontSize: fontSizes.caption }]}>{data.breakdown[rule.key] ?? 0}</Text>
                </View>
              ))}
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 4, lineHeight: 18 }}>
                {ttx('Only interactions from other people count, once per person per post. Ranks never go down.')}
              </Text>
            </View>
          )}
        </Animated.View>
      ) : null}
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  const { colors, radius } = useTheme();
  return (
    // alignSelf: the profile header centres its children, which shrank the
    // card to its content and wrapped the tier name ("Contrib-utor").
    <View style={{ alignSelf: 'stretch', marginHorizontal: 16, marginTop: 20, marginBottom: 4, padding: 16, borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
      {children}
    </View>
  );
}

function Divider() {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: 14 }} />;
}

const ruleFor = (key: RankBreakdownKey) => RANK_RULES.find(r => r.key === key)!;

/**
 * The two ways to earn that are in your own hands, each a shortcut to where you do it. They go through
 * openRoute, not router.push: the feed is a tab, and a push to a tab from outside the tab bar stacks a second
 * tab navigator (test/tabNavigation.test.ts).
 */
const MOVES = [
  { key: 'post', rule: ruleFor('posts'), label: 'Post an echo', Icon: PencilSimple, go: () => openRoute('/create-post') },
  { key: 'comment', rule: ruleFor('comments_made'), label: 'Comment on an echo', Icon: ChatCircle, go: () => openRoute('/(tabs)/home') },
] as const;

function NextMoves() {
  const { colors, font, fontSizes, radius } = useTheme();
  return (
    <View>
      <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.caption }]} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>
        {ttx('Quickest ways to move up')}
      </Text>
      <View style={{ marginTop: 8, gap: 8 }}>
        {MOVES.map(({ key, rule, label, Icon, go }) => (
          <Pressable
            key={key}
            onPress={go}
            accessibilityRole="button"
            accessibilityLabel={`${ttx(label)}, +${rule.value} ${ttx('points')}`}
            style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border }}
          >
            <Icon color={colors.textSecondary} size={ICON_SIZE.md} />
            <View style={{ flex: 1 }}>
              <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.caption }]} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>{ttx(label)}</Text>
              {rule.perDay ? (
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>
                  {ttx('Up to {n} a day').replace('{n}', String(rule.perDay))}
                </Text>
              ) : null}
            </View>
            <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.caption }]} maxFontSizeMultiplier={COMPACT_TEXT_SCALE}>{`+${rule.value}`}</Text>
            <CaretRight color={colors.textMuted} size={ICON_SIZE.xs} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}
