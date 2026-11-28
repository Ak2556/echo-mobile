import React, { useCallback, useState } from 'react';
import { openRoute } from '../lib/routing/openRoute';
import { ICON_SIZE } from '../lib/ui/icons';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { ChatCircleText, ShareNetwork, Target, UsersThree, SquaresFour , CheckCircle, Barbell, Wallet, ListChecks } from 'phosphor-react-native';
import { useFeature } from '../hooks/useFeature';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { useTheme } from '../lib/ui/theme';
import { useResponsiveLayout } from '../lib/ui/responsive';
import { useAppStore } from '../store/useAppStore';
import { TARGET_CATEGORIES, getTargetCategory } from '../lib/retention/targetCategories';
import { getTodayProductivity, type TodayProductivity } from '../lib/core/localSearch';
import { buildTargetProgressDigest, type TargetProgressDigest } from '../lib/retention/targetProgress';
import { fetchCrossAppProgress, type CrossAppProgress } from '../lib/retention/targetProgressRemote';
import { setPendingPublishContext } from '../lib/feed/publishContext';
import { IconBadge } from '../components/ui/IconBadge';
import { ttx } from '../lib/i18n/i18n';
import { WARM } from '../lib/ui/fixedColors';
import { getCurrencySymbol, type CurrencyCode } from '../lib/mini-apps/currency';

export default function TargetProgressScreen() {
  const router = useRouter();
  const salonsEnabled = useFeature('salons');
  const { colors, radius, font, fontSizes } = useTheme();
  const layout = useResponsiveLayout();
  const targetCategory = useAppStore(s => s.targetCategory);
  const targetOutcome = useAppStore(s => s.targetOutcome);
  const setTargetCategory = useAppStore(s => s.setTargetCategory);
  const setTargetOutcome = useAppStore(s => s.setTargetOutcome);
  const category = getTargetCategory(targetCategory);
  const [productivity, setProductivity] = useState<TodayProductivity | null>(null);
  const [cross, setCross] = useState<CrossAppProgress | null>(null);

  useFocusEffect(
    useCallback(() => {
      let mounted = true;
      getTodayProductivity()
        .then(next => { if (mounted) setProductivity(next); })
        .catch(() => { if (mounted) setProductivity(null); });
      fetchCrossAppProgress()
        .then(next => { if (mounted) setCross(next); })
        .catch(() => { if (mounted) setCross(null); });
      return () => { mounted = false; };
    }, []),
  );

  const digest: TargetProgressDigest | null = productivity
    ? buildTargetProgressDigest(category, targetOutcome, productivity)
    : null;

  const shareProgress = () => {
    if (!digest) return;
    setPendingPublishContext({
      initialTitle: digest.title,
      initialAuthorNote: 'Progress update from my EchoX target system.',
    });
    router.push({
      pathname: '/share',
      params: { prompt: digest.prompt, response: digest.response },
    });
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={ttx("Progress")} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[layout.contentStyle, {
          paddingHorizontal: layout.gutter,
          paddingTop: 18,
          paddingBottom: layout.bottomChromePadding + 24,
          gap: 16,
        }]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge color={colors.accent} size={48} radius={16}>
            <Target color={colors.onAccent} size={25} weight="bold" />
          </IconBadge>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[font.display, { color: colors.text, fontSize: 27, lineHeight: 32 }]}>
              {category.label}
            </Text>
            <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.small, lineHeight: 19 }]} numberOfLines={2}>
              {targetOutcome.trim() || category.outcome}
            </Text>
          </View>
        </View>

        {/* Choosing the target lives here (moved from the Tools tab, 2026-11-28).
            Settings → Target tools opens this screen. */}
        <View style={{ gap: 10 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -layout.gutter, paddingHorizontal: layout.gutter }}>
            {TARGET_CATEGORIES.map(option => {
              const active = option.id === category.id;
              return (
                <Pressable key={option.id} onPress={() => setTargetCategory(option.id)} accessibilityRole="button" accessibilityState={{ selected: active }}>
                  <View style={{ height: 34, borderRadius: radius.full, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? colors.accent : colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: active ? colors.accent : colors.border }}>
                    <Text style={[font.bodyMedium, { color: active ? colors.onAccent : colors.textSecondary, fontSize: 13 }]}>{ttx(option.label)}</Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
          <TextInput
            value={targetOutcome}
            onChangeText={setTargetOutcome}
            placeholder={ttx("What do you want to get done? (optional)")}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={ttx("Your goal in your own words")}
            style={{ color: colors.text, borderRadius: radius.lg, paddingHorizontal: 15, paddingVertical: 12, backgroundColor: colors.surface, fontSize: 14.5, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}
          />
        </View>

        {cross ? (
          <View style={{ borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 16 }}>
            <Text style={[font.bodyBold, { color: colors.text, fontSize: 15, marginBottom: 12 }]}>{ttx("Across your tools")}</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <CrossStat icon={<CheckCircle color={WARM.olive} size={ICON_SIZE.sm} weight="fill" />} value={`${cross.habitBestStreak}`} label={ttx("day streak")} />
              <CrossStat icon={<Barbell color={WARM.sage} size={ICON_SIZE.sm} weight="fill" />} value={`${cross.fitnessWorkoutsWeek}`} label={ttx("workouts · wk")} />
              <CrossStat icon={<ListChecks color={WARM.steel} size={ICON_SIZE.sm} weight="fill" />} value={`${cross.tasksOpen}`} label={cross.tasksDueToday ? `open · ${cross.tasksDueToday} due` : 'open tasks'} />
              <CrossStat icon={<Wallet color={WARM.ochre} size={ICON_SIZE.sm} weight="fill" />} value={`${cross.expenseCurrency ? getCurrencySymbol(cross.expenseCurrency as CurrencyCode) : ''}${Math.round(cross.expenseNetMonth)}`} label={ttx("net · mo")} />
            </View>
          </View>
        ) : null}

        {!digest ? (
          <View style={{ paddingVertical: 60, alignItems: 'center' }}>
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : (
          <>
            <View style={{ borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 16 }}>
              <Text style={[font.bodyBold, { color: colors.text, fontSize: 15, marginBottom: 10 }]}>{ttx("Today's proof")}</Text>
              {digest.response.split('\n').slice(1, 6).map(line => (
                <Text key={line} style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 20, marginBottom: 6 }]}>
                  {line}
                </Text>
              ))}
            </View>

            <View style={{ gap: 10 }}>
              <ActionButton
                icon={<SquaresFour color={colors.onAccent} size={18} weight="bold" />}
                label={ttx("Open target tools")}
                caption={ttx("Jump straight to the mini apps for this target.")}
                onPress={() => openRoute('/(tabs)/apps' as Href)}
                filled
              />
              <ActionButton
                icon={<ShareNetwork color={colors.accent} size={18} weight="bold" />}
                label={ttx("Share progress")}
                caption={ttx("Create a public post from the current progress digest.")}
                onPress={shareProgress}
              />
              <ActionButton
                icon={<ChatCircleText color={colors.accent} size={18} weight="bold" />}
                label={ttx("Do this with someone")}
                caption={ttx("Invite a partner from messages and keep each other accountable.")}
                onPress={() => router.push('/messages' as Href)}
              />
              {salonsEnabled && (
                <ActionButton
                  icon={<UsersThree color={colors.accent} size={18} weight="bold" />}
                  label={ttx("Start a group")}
                  caption={ttx("Use a salon for group tasks, weekly check-ins, and comparison.")}
                  onPress={() => router.push('/salons' as Href)}
                />
              )}
            </View>

            <View style={{ borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 16 }}>
              <Text style={[font.bodyBold, { color: colors.text, fontSize: 15, marginBottom: 12 }]}>{ttx("Compare progress")}</Text>
              {digest.comparison.map((row, index) => (
                <View key={row.label} style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 10,
                  borderBottomWidth: index < digest.comparison.length - 1 ? StyleSheet.hairlineWidth : 0,
                  borderBottomColor: colors.border,
                  gap: 10,
                }}>
                  <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.small, flex: 1 }]} numberOfLines={1}>
                    {row.label}
                  </Text>
                  <Metric label={ttx("You")} value={row.you} />
                  <Metric label={ttx("Partner")} value={row.partner} />
                  <Metric label={ttx("Group")} value={row.group} />
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ActionButton({
  icon,
  label,
  caption,
  onPress,
  filled = false,
}: {
  icon: React.ReactNode;
  label: string;
  caption: string;
  onPress: () => void;
  filled?: boolean;
}) {
  const { colors, radius, font, fontSizes } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={{
        borderRadius: radius.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: filled ? colors.accent : colors.border,
        backgroundColor: filled ? colors.accent : colors.surface,
        padding: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <IconBadge color={colors.accent} size={34} radius={12} muted={!filled}>
        {icon}
      </IconBadge>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[font.bodyBold, { color: filled ? colors.onAccent : colors.text, fontSize: fontSizes.label }]}>
          {label}
        </Text>
        <Text style={[font.body, { color: filled ? colors.onAccent : colors.textMuted, opacity: filled ? 0.78 : 1, fontSize: fontSizes.meta, lineHeight: 17, marginTop: 2 }]}>
          {caption}
        </Text>
      </View>
    </Pressable>
  );
}

function CrossStat({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  const { colors, font } = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0, borderRadius: 14, backgroundColor: colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, padding: 11 }}>
      {icon}
      <Text style={[font.display, { color: colors.text, fontSize: 19, lineHeight: 23, marginTop: 6 }]} numberOfLines={1}>{value}</Text>
      <Text style={[font.body, { color: colors.textMuted, fontSize: 10.5, marginTop: 1 }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  const { colors, font, fontSizes } = useTheme();
  return (
    <View style={{ minWidth: 58, alignItems: 'flex-end' }}>
      <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.meta }]} numberOfLines={1}>
        {value}
      </Text>
      <Text style={[font.body, { color: colors.textMuted, fontSize: 10 }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
