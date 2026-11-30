import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, RefreshControl, ScrollView, Pressable, StyleSheet, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { useFeedMediaPrefetch } from '../../hooks/useFeedMediaPrefetch';
import { useRouter, useFocusEffect } from 'expo-router';
import Animated, {
  FadeIn,
  FadeOut,
  useSharedValue,
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  type SharedValue,
} from 'react-native-reanimated';
import { EdgeGlass } from '../../components/ui/EdgeGlass';
import { EchoWordmark } from '../../components/ui/EchoWordmark';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowUpRight, At, Bell, Waveform, TrendUp, PencilSimpleLine, GitBranch, ChatCircleText, X, Envelope } from 'phosphor-react-native';
import { isAutoUsername } from '../../lib/social/username';
import { AdCard } from "../../components/feed/AdCard";
import { useRandomAd } from "../../hooks/useAds";
import { FeedCard } from '../../components/feed/FeedCard';
import { StoryCircles } from '../../components/feed/StoryCircles';
import { FeedCardSkeleton } from '../../components/ui/Skeleton';
import { Avatar } from '../../components/ui/Avatar';
import { useActiveVideoStore } from '../../store/useActiveVideoStore';
import { useInfiniteFeed, useTrendingEvolutions } from '../../hooks/useFeed';
import { setReadableFeed } from '../../lib/voice/readFeed';
import { useVoiceScreenActions } from '../../lib/voice/useVoiceScreenActions';
import { useToggleRemoteBookmark, useToggleRemoteLike, useToggleRemoteRepost, useToggleRemoteFollow } from '../../hooks/useSupabaseSocial';
import { useFollow } from '../../hooks/queries/useFollow';
import { EvolutionGroup, FeedItem } from '../../types';
import { useTheme } from '../../lib/ui/theme';
import { useLeading, useTracking } from '../../lib/ui/tracking';
import { noteScroll } from '../../lib/ui/scrollActivity';
import { useTabBarScroll } from '../../lib/ui/tabBarCollapse';
import { useAppStore } from '../../store/useAppStore';
import { FollowingEmptyState } from '../../components/feed/FollowingEmptyState';
import { getDeviceTier } from '../../lib/ui/deviceTier';
import { usePerformanceProfile } from '../../lib/ui/performance';
import { groupDiscovery } from '../../lib/feed/echoUX';
import { useNewEchoes } from '../../hooks/useNewEchoes';
import { ErrorState, classifyError } from '../../components/common/ErrorState';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { HeaderActionButton } from '../../components/ui/HeaderActionButton';
import { UserRow } from '../../components/feed/UserRow';
import { EmptyState } from '../../components/common/EmptyState';
import { useSuggestedUsers } from '../../hooks/queries/useSuggestedUsers';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { feedbackHaptic } from '../../lib/ui/accentDesign';
import { pingDailyActivity } from '../../lib/retention/retention';
import { recordAppOpen } from '../../lib/ai/personalNudges';
import { useFeature } from '../../hooks/useFeature';
import { getTopPerspectiveSummary } from '../../lib/ai/perspectives';
import { track } from '../../lib/core/analytics';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { MoodCheckInCard } from '../../components/mood/MoodCheckInCard';
import { useTutorialTarget } from '../../hooks/useTutorialTarget';
import { useTutorialStore } from '../../store/tutorialStore';
import { ttx, useI18n, type TranslationKey } from '../../lib/i18n/i18n';
import { DAILY_THOUGHTS, pickThought, thoughtById, todayKey } from '../../lib/retention/dailyThoughts';
import { personName } from '../../lib/social/personName';

import { useUserRefresh } from '../../hooks/useUserRefresh';
import { capFeed, feedHasEnded } from '../../lib/feed/feedEnd';
import { FeedEnd } from '../../components/feed/FeedEnd';


const NAV_BAR_HEIGHT = 56;
const SENSITIVE_TAGS = new Set(['nsfw', 'adult', 'explicit', 'mature', '18+', '18plus', 'gore', 'graphic', 'disturbing']);

// Stable viewability config for voice "act on the post in view".
const VOICE_VIEWABILITY = { itemVisiblePercentThreshold: 60 };

function SectionHeader({ label, sub }: { label: string; sub?: string; icon?: React.ReactNode }) {
  const tracking = useTracking();
  const { colors, font, fontSizes } = useTheme();
  const layout = useResponsiveLayout();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'baseline',
        paddingHorizontal: layout.gutter,
        marginTop: layout.isDesktop ? 28 : 32,
        marginBottom: 14,
        gap: 8,
      }}
    >
      <Text style={[font.bodySemibold, { color: colors.textMuted, fontSize: fontSizes.meta, letterSpacing: tracking(1.4), textTransform: 'uppercase' }]}>{label}</Text>
      {sub && (
        <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta }]}>
          · {sub}
        </Text>
      )}
    </View>
  );
}

function HomeHero({
  name,
  t,
  scrollY,
  reduceMotion,
}: {
  name: string;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  scrollY: SharedValue<number>;
  reduceMotion: boolean;
}) {
  const tracking = useTracking();
  const leading = useLeading();
  const { colors, font } = useTheme();
  const layout = useResponsiveLayout();

  // Kinetic, not decorative. The masthead is the largest thing on the screen,
  // so as the feed comes up it compresses and lifts slightly faster than the
  // list scrolls — the greeting gets out of the way of the content instead of
  // simply sliding off. Anchored at the left edge so the type shrinks towards
  // its own margin rather than towards the middle of the screen.
  const kinetic = useAnimatedStyle(() => {
    if (reduceMotion) return {};
    const p = interpolate(scrollY.value, [0, 140], [0, 1], Extrapolation.CLAMP);
    return {
      transform: [
        { translateY: -p * 26 },
        { scale: 1 - p * 0.14 },
      ],
      opacity: 1 - p * 0.45,
    };
  });

  return (
    <Animated.View
      style={[
        { marginHorizontal: layout.gutter, marginTop: layout.isDesktop ? 24 : 16, marginBottom: 8,
          transformOrigin: 'left center' },
        kinetic,
      ]}
    >
      {/* Typography as the primary move, not a neutral delivery vehicle: the
          greeting is set large, tight and optically negative-tracked, so the
          first thing on screen reads as a masthead rather than a label.
          Line height sits just under the point size — at this scale generous
          leading reads as looseness, not air.

          maxFontSizeMultiplier is deliberate. OS Dynamic Type and the in-app
          fontScale compound with nothing capping them, so at large accessibility
          sizes this would push the whole feed off screen. */}
      <Text
        style={[
          font.displayBlack,
          {
            color: colors.text,
            fontSize: layout.isPhone ? 46 : 60,
            lineHeight: leading(layout.isPhone ? 46 : 60, layout.isPhone ? 46 : 60),
            letterSpacing: tracking(layout.isPhone ? -1.6 : -2.1),
          },
        ]}
        numberOfLines={2}
        maxFontSizeMultiplier={1.15}
      >
        {name ? t('home.welcomeBack', { name }) : t('home.buildToday')}
      </Text>
    </Animated.View>
  );
}

/**
 * A single reflective thought, personalized to the user's interests, shown once
 * per day. Dismissing it (the ✕) hides it until tomorrow, when a new, never-
 * repeated thought takes its place. The day's pick is pinned in the store so it
 * stays stable across re-renders and restarts.
 */
function DailyThought() {
  const tracking = useTracking();
  const { colors, font, fontSizes } = useTheme();
  const { t } = useI18n();
  const layout = useResponsiveLayout();
  const interests = useAppStore(s => s.interests);
  const dailyThought = useAppStore(s => s.dailyThought);
  const setDailyThought = useAppStore(s => s.setDailyThought);
  const seenThoughtIds = useAppStore(s => s.seenThoughtIds);
  const setSeenThoughtIds = useAppStore(s => s.setSeenThoughtIds);
  const dismissedOn = useAppStore(s => s.dailyThoughtDismissedOn);
  const dismissDailyThought = useAppStore(s => s.dismissDailyThought);
  const key = todayKey();
  const assignedRef = useRef<string | null>(null);

  // Today's pinned pick if we already chose one; otherwise a fresh pick so the
  // card renders immediately (the effect below persists the choice).
  const active = useMemo(() => {
    if (dailyThought?.dayKey === key) {
      const pinned = thoughtById(dailyThought.id);
      if (pinned) return pinned;
    }
    return pickThought({ interests, seenIds: seenThoughtIds });
  }, [dailyThought, key, interests, seenThoughtIds]);

  // On a new day, pin the pick and mark it seen (starting a fresh cycle once the
  // whole pool has been shown). Runs at most once per day.
  useEffect(() => {
    if (dailyThought?.dayKey === key || assignedRef.current === key) return;
    assignedRef.current = key;
    const nextSeen = seenThoughtIds.includes(active.id) ? seenThoughtIds : [...seenThoughtIds, active.id];
    setSeenThoughtIds(nextSeen.length >= DAILY_THOUGHTS.length ? [active.id] : nextSeen);
    setDailyThought({ dayKey: key, id: active.id });
  }, [key, dailyThought, active, seenThoughtIds, setSeenThoughtIds, setDailyThought]);

  if (dismissedOn === key) return null;

  return (
    <Animated.View
      entering={FadeIn.duration(260)}
      exiting={FadeOut.duration(180)}
      style={{ marginHorizontal: layout.gutter, marginTop: 12, marginBottom: 32 }}
    >
      {/* No glow behind the quote. A full-width olive wash read as a band with
          an edge in dark and as a grey smear on the light page (iPhone,
          2026-11-27); the quote's own type carries it. */}
      <View>
        <View style={{ paddingTop: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Waveform color={colors.accent} size={ICON_SIZE.xs} weight="fill" />
              <Text style={[font.bodySemibold, { color: colors.accent, fontSize: fontSizes.caption, letterSpacing: tracking(1.3), textTransform: 'uppercase' }]}>
                {t('home.thoughtForToday')}
              </Text>
            </View>
            <Pressable
              onPress={() => dismissDailyThought(key)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={t('home.dismissThought')}
              style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
            >
              <X color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
            </Pressable>
          </View>
          <Text style={[font.display, { color: colors.text, fontSize: layout.isPhone ? 20 : 24, lineHeight: layout.isPhone ? 28 : 32 }]}>
            {`\u201C${active.text}\u201D`}
          </Text>
        </View>
      </View>
    </Animated.View>
  );
}

/**
 * The single next-step card shown on a new user's focused home — replaces the
 * old checklist + first-echo coach + daily card trio. Picks ONE action by
 * priority (chat → first Echo → daily question) so there's exactly one obvious
 * thing to do.
 */
function HomeNextStep({ hasStartedFirstChat, publishedCount, t }: {
  hasStartedFirstChat: boolean;
  publishedCount: number;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}) {
  const router = useRouter();
  const { colors, font, fontSizes, lineHeights, radius } = useTheme();
  const layout = useResponsiveLayout();
  const target = useTutorialTarget('home-nextstep');

  const step = !hasStartedFirstChat
    ? {
        icon: <ChatCircleText color={colors.onAccent} size={22} weight="fill" />,
        title: t('home.nextStartChat'),
        body: t('home.nextStartChatBody'),
        route: '/(tabs)/chat' as const,
      }
    : publishedCount === 0
      ? {
          icon: <PencilSimpleLine color={colors.onAccent} size={22} weight="fill" />,
          title: t('home.nextShareEcho'),
          body: t('home.nextShareEchoBody'),
          route: '/create-post' as const,
        }
      : {
          icon: <Waveform color={colors.onAccent} size={22} weight="fill" />,
          title: t('home.nextDaily'),
          body: t('home.nextDailyBody'),
          route: '/daily-question' as const,
        };

  return (
    <View
      ref={target.ref}
      onLayout={target.onLayout}
      style={{ marginHorizontal: layout.gutter, marginTop: 6, marginBottom: 12 }}
    >
      <AnimatedPressable
        onPress={() => router.push(step.route)}
        haptic="medium"
        style={{ borderRadius: radius.xl, overflow: 'hidden' }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 16, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.xl }}>
          <View style={{ width: 44, height: 44, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent }}>
            {step.icon}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[font.display, { color: colors.text, fontSize: 17, lineHeight: 22 }]}>{step.title}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: fontSizes.caption, lineHeight: lineHeights.caption, marginTop: 2 }}>
              {step.body}
            </Text>
          </View>
          <ArrowUpRight color={colors.text} size={ICON_SIZE.md} weight="bold" />
        </View>
      </AnimatedPressable>
    </View>
  );
}

// Accounts from before the onboarding gate still carry a generated handle like
// @user_kavish_17583, shown publicly on every post (2026-09-30 audit: 24 of 48
// profiles). This asks once per Home visit until they pick one; it goes away
// on its own when Edit Profile saves a real handle.
function ChooseHandleCard({ username }: { username: string }) {
  const router = useRouter();
  const { colors, font, fontSizes, lineHeights, radius } = useTheme();
  const layout = useResponsiveLayout();
  return (
    <View style={{ marginHorizontal: layout.gutter, marginTop: 6, marginBottom: 12 }}>
      <AnimatedPressable
        onPress={() => router.push('/edit-profile')}
        haptic="light"
        accessibilityRole="button"
        accessibilityLabel={`${ttx('Choose your username')}. @${username}`}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
          <View style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.accent}1F` }}>
            <At color={colors.accent} size={ICON_SIZE.md} weight="bold" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.body }]}>{ttx('Choose your username')}</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, lineHeight: lineHeights.caption, marginTop: 2 }} numberOfLines={2}>
              {ttx('People see you as')} @{username}
            </Text>
          </View>
          <ArrowUpRight color={colors.textMuted} size={18} weight="bold" />
        </View>
      </AnimatedPressable>
    </View>
  );
}

// One name per scope, shared by the chip and the section header under it, so
// the header names the list actually shown ('forYou' is the Trending chip).
function feedScopeLabel(
  scope: 'semantic' | 'forYou' | 'following' | 'latest',
  t: (key: TranslationKey) => string,
): string {
  return scope === 'semantic' ? t('home.forYou') : scope === 'forYou' ? t('home.trending') : scope === 'following' ? t('home.following') : t('home.latest');
}

function FeedScopeRail({
  feedScope,
  setFeedScope,
  t,
}: {
  feedScope: 'semantic' | 'forYou' | 'following' | 'latest';
  setFeedScope: (scope: 'semantic' | 'forYou' | 'following' | 'latest') => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}) {
  const { colors, font, fontSizes, radius } = useTheme();
  const layout = useResponsiveLayout();
  return (
    <View style={{ marginHorizontal: layout.gutter, marginTop: 2, marginBottom: 14 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {(['semantic', 'forYou', 'following', 'latest'] as const).map(scope => {
          const active = feedScope === scope;
          const label = feedScopeLabel(scope, t);
          return (
            <Pressable
              key={scope}
              onPress={() => { void feedbackHaptic('select'); setFeedScope(scope); }}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              style={{
                minHeight: 36,
                borderRadius: radius.full,
                backgroundColor: active ? colors.accent : colors.surface,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: active ? colors.accent : colors.border,
                paddingHorizontal: 14,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={[font.bodySemibold, { color: active ? colors.onAccent : colors.textSecondary, fontSize: fontSizes.small }]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export default function DiscoverScreen() {
  const tracking = useTracking();
  // Read through the hook, not the compiled map: these re-render when a flag
  // is flipped remotely, which is the point of the kill switch.
  const dailyQuestionEnabled = useFeature('dailyQuestion');
  const storiesEnabled = useFeature('stories');

  // How far beyond the viewport FlashList renders, in px. Every rendered video
  // card constructs a native player, so this is effectively a cap on concurrent
  // hardware decoders. FlashList's default is generous and tuned for cheap
  // cells; video cells are not cheap.
  const videoDrawDistance = useMemo(() => {
    let tier: 'high' | 'mid' | 'low' = 'mid';
    try { tier = getDeviceTier(); } catch { /* unknown device stays on mid */ }
    return tier === 'high' ? 600 : tier === 'mid' ? 300 : 120;
  }, []);

  const router = useRouter();
  const {
    data: feedData,
    isLoading,
    refetch,
    isError,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteFeed();
  const { refreshing: pulling, onRefresh: onPull } = useUserRefresh(refetch);
  const feed = useMemo(() => feedData?.pages.flat() ?? [], [feedData]);
  const newEchoes = useNewEchoes();
  // Voice contextual actions operate on the post currently in view.
  const remoteLike = useToggleRemoteLike();
  const remoteBm = useToggleRemoteBookmark();
  const remoteRp = useToggleRemoteRepost();
  const follow = useFollow();
  const listRef = useRef<any>(null);
  const currentEchoRef = useRef<any>(null);
  const { colors, animation, font, fontSizes, lineHeights, radius } = useTheme();
  const { data: randomAd } = useRandomAd();

  const { t } = useI18n();
  const performance = usePerformanceProfile('hot');
  // One selector per value: this was `useAppStore()` with no selector, which re-rendered the
  // whole Home screen, and so rebuilt the feed list's props, on any write anywhere in the store.
  const username = useAppStore(s => s.username);
  const displayName = useAppStore(s => s.displayName);
  const avatarColor = useAppStore(s => s.avatarColor);
  const avatarUrl = useAppStore(s => s.avatarUrl);
  const interests = useAppStore(s => s.interests);
  const followingIds = useAppStore(s => s.followingIds);
  const publishedCount = useAppStore(s => s.publishedEchoes.length);
  const hasCompletedFirstRun = useAppStore(s => s.hasCompletedFirstRun);
  const messagesBySession = useAppStore(s => s.messagesBySession);
  const hasStartedFirstChat = useMemo(
    () => Object.values(messagesBySession).some(messages => messages.some(message => message.role === 'user')),
    [messagesBySession],
  );
  // Progressive disclosure: a user who just came through the first-run value
  // moment gets a focused home — one clear next action, the feed, nothing else
  // competing above the fold — until they engage (post or chat), then they
  // graduate to the full rich home. Gated on the first-run flag (not just local
  // activity) so returning users on a fresh device are never demoted.
  const isEngaged = publishedCount > 0 || hasStartedFirstChat;
  const focusedHome = hasCompletedFirstRun && !isEngaged;

  // Interactive coach-mark tour — runs once for a fresh first-run user.
  const feedTarget = useTutorialTarget('home-feed');
  const composeTarget = useTutorialTarget('compose-fab');
  const startTour = useTutorialStore(s => s.startTour);
  const hasSeenHomeTutorial = useAppStore(s => s.hasSeenHomeTutorial);
  useEffect(() => {
    if (focusedHome && !hasSeenHomeTutorial) {
      const t = setTimeout(() => startTour('home'), 650);
      return () => clearTimeout(t);
    }
  }, [focusedHome, hasSeenHomeTutorial, startTour]);
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const remote = isSupabaseRemote();
  const { data: suggestedUsers = [] } = useSuggestedUsers();
  const followMut = useToggleRemoteFollow();
  const { data: evolvingNow = [] } = useTrendingEvolutions(8);
  useEffect(() => { pingDailyActivity(); recordAppOpen('feed'); }, []);

  const scrollY = useSharedValue(0);
  // The filter chips live in the list header, so they scroll away with it.
  // Each feed also has its own length, so after a switch the chips could end
  // up far above the viewport and switching again meant scrolling all the way
  // up (2026-09-30 audit). Once the in-list row passes under the header, a
  // pinned copy shows below it. railY is the row's offset in the list header;
  // the pinned state flips only on crossings, not on every scroll frame.
  const railYRef = useRef<number | null>(null);
  const railPinnedRef = useRef(false);
  const [railPinned, setRailPinned] = useState(false);
  const onTabBarScroll = useTabBarScroll();
  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    scrollY.value = y;
    noteScroll();
    onTabBarScroll(y);
    const pinned = railYRef.current != null && y > railYRef.current;
    if (pinned !== railPinnedRef.current) {
      railPinnedRef.current = pinned;
      setRailPinned(pinned);
    }
  }, [scrollY, onTabBarScroll]);

  const headerHeight = insets.top + (layout.isDesktop ? 64 : NAV_BAR_HEIGHT);
  // The glass arrives as the feed moves under it. EdgeGlass owns everything the
  // header used to hand-roll here — the blur ramp, the tint, the fade — so all
  // that is left to drive is whether the backdrop is there at all.
  const glassOpacityStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 40], [0, 1], Extrapolation.CLAMP),
  }));

  const handlePressThread = useCallback(
    (item: FeedItem) => router.push(`/thread/${item.id}`),
    [router]
  );

  const grouped = useMemo(
    () => groupDiscovery(feed ?? [], interests, followingIds),
    [feed, interests, followingIds],
  );

  const feedScope = useAppStore(s => s.feedScope);
  const setFeedScope = useAppStore(s => s.setFeedScope);

  // A new feed unpins the rail. Swapping the list's data moved it WITHOUT a
  // scroll event, so the pinned copy of the rail stayed on screen over the
  // greeting (iOS sim, 2026-11-29). The scroll request is best effort: on iOS
  // the list settles with the in-list rail just under the header, not at 0.
  const firstScopeRef = useRef(true);
  useEffect(() => {
    if (firstScopeRef.current) { firstScopeRef.current = false; return; }
    try { listRef.current?.scrollToOffset?.({ offset: 0, animated: false }); } catch { /* list not mounted */ }
    scrollY.value = 0;
    railPinnedRef.current = false;
    setRailPinned(false);
  }, [feedScope, scrollY]);
  const sensitiveContentFilter = useAppStore(s => s.sensitiveContentFilter);
  const unreadNotifs = useAppStore(s => s.notifications.filter(n => !n.isRead).length);

  const scopedAll = useMemo(() => {
    if (!feed) return [];
    let result: typeof feed;
    if (feedScope === 'following') {
      const followingSet = new Set(followingIds);
      result = feed; // backend already filters following feed
    } else if (feedScope === 'forYou') {
      result = grouped.rising.length > 0 ? grouped.rising : feed;
    } else {
      result = grouped.forYou.length > 0 ? grouped.forYou : feed;
    }
    if (sensitiveContentFilter) {
      result = result.filter(f => !f.hashtags?.some(tag => SENSITIVE_TAGS.has(tag.toLowerCase().replace(/^#/, ''))));
    }
    return result;
  }, [feed, feedScope, followingIds, grouped.forYou, grouped.rising, sensitiveContentFilter]);

  // One visit ends after FEED_VISIT_LIMIT posts (lib/feed/feedEnd.ts): the page promises a feed that ends.
  const popularItems = useMemo(() => capFeed(scopedAll), [scopedAll]);
  const feedEnded = feedHasEnded(popularItems.length, !!hasNextPage);
  // Publish visible posts so the voice "read the feed to me" command can read them.
  useEffect(() => { setReadableFeed(popularItems); }, [popularItems]);

  // Voice contextual actions (like/bookmark/repost/follow/open the post in view,
  // plus scroll/refresh). Registered once; reads live refs so it stays stable.
  const popularItemsRef = useRef(popularItems);
  popularItemsRef.current = popularItems;
  const setActiveEchoId = useActiveVideoStore(s => s.setActiveEchoId);
  const prefetchMedia = useFeedMediaPrefetch();
  // The rows the list is showing, for the prefetch below. Assigned where they are built.
  const feedRowsRef = useRef<{ type: string; item?: { id: string; mediaUris?: string[]; videoUri?: string } }[]>([]);
  const onVoiceViewable = useRef(({ viewableItems }: { viewableItems: { item?: any; index?: number | null }[] }) => {
    const first = viewableItems?.find((v) => v?.item?.id)?.item;
    const firstIndex = viewableItems?.find((v) => v?.item?.id)?.index;
    if (typeof firstIndex === 'number') {
      // The next few cards' photos, and the first frame of the next videos, start
      // loading now rather than when their card scrolls into the draw distance.
      const rows = feedRowsRef.current.slice(firstIndex + 1, firstIndex + 6);
      prefetchMedia(rows.flatMap(r => (r.type === 'post' && r.item ? [r.item] : [])));
    }
    if (first) {
      currentEchoRef.current = first;
      setActiveEchoId(first.id);
    } else {
      setActiveEchoId(null);
    }
  }).current;
  
  useFocusEffect(
    useCallback(() => {
      // Focus: do nothing, viewability config will update it
      return () => {
        // Blur: clear active video so it doesn't block other screens
        setActiveEchoId(null);
      };
    }, [setActiveEchoId])
  );

  // Focus-scoped, not mount-scoped. This screen stays mounted behind the other
  // tabs, so registering in useEffect(..., []) left these handlers live while
  // the user was on Explore — "like this" quietly acted on the home feed's
  // current post instead of whatever was on screen.
  useVoiceScreenActions({
    postAction: (action) => {
      const e = currentEchoRef.current ?? popularItemsRef.current[0];
      if (!e?.id) return false;
      switch (action) {
        case 'like': remoteLike.mutate({ echoId: e.id, like: !e.isLiked }); return true;
        case 'bookmark': remoteBm.mutate({ echoId: e.id, bookmark: !e.isBookmarked }); return true;
        case 'repost': remoteRp.mutate({ echoId: e.id, repost: !e.isReposted }); return true;
        case 'follow': if (e.userId) { follow.toggle(e.userId); return true; } return false;
        case 'open': router.push(`/thread/${e.id}`); return true;
        default: return false;
      }
    },
    refresh: () => { void refetch(); },
    scroll: (dir) => { try { listRef.current?.scrollToOffset?.({ offset: dir === 'up' ? 0 : 100000, animated: true }); } catch { /* ignore */ } },
  });

  // Desktop web and iPad in landscape: two-column masonry inside a wider centred
  // container. Phone and iPad portrait: one column capped at a reading width,
  // centred so cards never stretch edge to edge. The header shares the feed's
  // width so everything aligns.
  const tabletLandscape = layout.isTablet && layout.width > layout.height;
  const useMasonry = layout.isDesktop || tabletLandscape;
  const feedMaxWidth = useMasonry ? layout.wideMaxWidth : layout.contentMaxWidth;
  const feedContainerStyle = {
    width: '100%' as const,
    maxWidth: feedMaxWidth,
    alignSelf: 'center' as const,
  };

  const ListHeader = (
    <View style={feedContainerStyle}>
      <HomeHero
        scrollY={scrollY}
        reduceMotion={performance.reduceMotion}
        // Greet people by the name they chose. The profile screen, the chat
        // greeting and this line were showing two different identities for the
        // same person — "Akash" in Chat, "akashhere12" here.
        name={personName({ displayName, username })}
        t={t}
      />
      {isAutoUsername(username) && <ChooseHandleCard username={username} />}
      {/* A single interest-tuned thought, once a day, dismissible with ✕. */}
      {!focusedHome && <DailyThought />}
      {/* New users get ONE clear next action instead of three competing cards
          (old checklist + first-echo coach + daily card). */}
      {focusedHome && (
        <HomeNextStep hasStartedFirstChat={hasStartedFirstChat} publishedCount={publishedCount} t={t} />
      )}
      {/* The daily-question ritual is the north-star action — it leads on an
          engaged home, right under the greeting, before the feed controls. */}
      {dailyQuestionEnabled && !focusedHome && (
        <Pressable onPress={() => router.push('/daily-question')} style={{ marginHorizontal: layout.gutter, marginTop: 4, marginBottom: 6 }}>
          {/* Mono palette: a plain card with a border. The orange gradient was the
              loudest thing on the screen and fought the posts below it. */}
          <View style={{ borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 18, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={[font.display, { color: colors.text, fontSize: 18, lineHeight: 24 }]}>
                {t('home.todayQuestion')}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: fontSizes.meta, marginTop: 2, ...font.bodyMedium }}>
                {t('home.tapToAnswer')}
              </Text>
            </View>
            <ArrowUpRight color={colors.text} size={ICON_SIZE.md} weight="bold" />
          </View>
        </Pressable>
      )}
      {/* One tap a day; it shapes how Echo's notifications sound. Hides itself
          once answered or dismissed. */}
      {!focusedHome && <MoodCheckInCard />}
      {!focusedHome && (
        <View onLayout={e => { railYRef.current = e.nativeEvent.layout.y; }}>
          <FeedScopeRail feedScope={feedScope} setFeedScope={setFeedScope} t={t} />
        </View>
      )}
      {!focusedHome && storiesEnabled && !remote && (
        <>
          <SectionHeader label={t('home.yourStories')} />
          <StoryCircles />
        </>
      )}
      {!focusedHome && evolvingNow.length > 0 && (
        <>
          <SectionHeader label={t('home.evolvingNow')} sub={t('home.perspectives')} icon={<GitBranch color={colors.accent} size={ICON_SIZE.sm} weight="bold" />} />
          <EvolvingNowRail items={evolvingNow} />
        </>
      )}
      <View ref={feedTarget.ref} onLayout={feedTarget.onLayout}>
        {/* Trending, Following and Latest are already named by the selected chip
            right above, so a section label repeating it ("LATEST") is dropped
            (iPhone, 2026-11-27). For You keeps its own "Top conversations". */}
        {focusedHome || feedScope === 'forYou'
          ? <SectionHeader label={focusedHome ? t('home.fromCommunity') : t('home.topConversations')} sub={focusedHome ? undefined : t('home.liveNow')} icon={<TrendUp color={colors.accent} size={ICON_SIZE.sm} weight="bold" />} />
          : <View style={{ height: 18 }} />}
      </View>
    </View>
  );

  const popularItemsWithAds = useMemo(() => {
    const arr: { type: string, item: any }[] = [];
    popularItems.forEach((item, index) => {
      arr.push({ type: 'post', item });
      if (randomAd && index > 0 && index % 5 === 0) {
        arr.push({ type: 'ad', item: randomAd });
      }
    });
    return arr;
  }, [popularItems, randomAd]);
  feedRowsRef.current = popularItemsWithAds as typeof feedRowsRef.current;

  const renderItem = useCallback(({ item, index }: { item: any, index: number }) => {
    if (item.type === 'ad') {
      return <AdCard ad={item.item} />;
    }
    return <FeedCard item={item.item} index={index} onPress={() => handlePressThread(item.item)} />;
  }, [useMasonry]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>

      {isLoading ? (
        <Animated.View entering={animation(FadeIn.duration(80))} style={{ flex: 1, paddingTop: headerHeight }}>
          <View style={feedContainerStyle}>
            {storiesEnabled && !remote && (
              <>
                <SectionHeader label={t('home.yourStories')} />
                <StoryCircles />
              </>
            )}
            <SectionHeader label={t('home.trending')} sub={t('common.live')} />
            <FeedCardSkeleton />
            <FeedCardSkeleton />
          </View>
        </Animated.View>
      ) : isError && popularItems.length === 0 ? (
        <View style={{ flex: 1, paddingTop: headerHeight, alignItems: 'center', justifyContent: 'center' }}>
          <ErrorState kind={classifyError(error)} onRetry={() => refetch()} />
        </View>
      ) : (
        <>
          {newEchoes.count > 0 && (
            <Pressable
              onPress={() => { newEchoes.reset(); refetch(); }}
              style={{
                position: 'absolute', top: headerHeight + 6, alignSelf: 'center', zIndex: 30,
                backgroundColor: colors.accent, paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.full,
              }}
            >
              <Text style={[font.bodyBold, { color: colors.onAccent, fontSize: fontSizes.small, lineHeight: lineHeights.small }]}>
                {t('home.newEchoes', { count: newEchoes.count, noun: newEchoes.count > 1 ? 'echoes' : 'echo' })}
              </Text>
            </Pressable>
          )}
          <FlashList 
            ref={listRef}
            // The home feed shows several video cards at once and there are no
            // server-side thumbnails, so releasing an inactive card's player
            // would replace a paused frame with a blank box. Cap how far ahead
            // the list renders instead: fewer mounted cards is fewer decoders,
            // without any visible placeholder. Scaled by device tier because
            // the whole point is what a low-RAM phone can hold at once.
            drawDistance={videoDrawDistance}
            onViewableItemsChanged={onVoiceViewable}
            viewabilityConfig={VOICE_VIEWABILITY}
            data={popularItemsWithAds}
            numColumns={useMasonry ? 2 : 1}
            masonry={useMasonry}
            optimizeItemArrangement={useMasonry}
            style={feedContainerStyle}
            renderItem={renderItem}
            getItemType={(item) => item.type}
            keyExtractor={(item, index) => item.type === 'ad' ? `ad-${index}` : item.item.id}
            contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: layout.bottomChromePadding }}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            onEndReached={() => { if (hasNextPage && !isFetchingNextPage) fetchNextPage(); }}
            onEndReachedThreshold={0.4}
            refreshControl={
              <RefreshControl
                refreshing={pulling}
                onRefresh={onPull}
                tintColor={colors.accent}
                progressViewOffset={headerHeight}
              />
            }
            ListHeaderComponent={ListHeader}
            ListFooterComponent={feedEnded ? <FeedEnd /> : null}
            ListEmptyComponent={
              feedScope === 'following' ? (
                <FollowingEmptyState 
                  suggestedUsers={remote ? suggestedUsers : []} 
                  onFollow={(userId: string) => followMut.mutate({ userId, follow: true })} 
                />
              ) : (
                <View style={{ paddingTop: 32 }}>
                  <EmptyState
                    icon={<ChatCircleText color={colors.accent} size={ICON_SIZE.xl} />}
                    title={t('home.communityQuietTitle')}
                    subtitle={t('home.communityQuietBody')}
                    actionLabel={t('home.openChat')}
                    onAction={() => router.push('/(tabs)/chat')}
                  />
                </View>
              )
            }
          />
        </>
      )}

      {railPinned && !focusedHome && (
        <View
          style={{ position: 'absolute', top: headerHeight, left: 0, right: 0, zIndex: 11, backgroundColor: colors.bg, paddingTop: 8 }}
        >
          <View style={{ width: '100%', maxWidth: feedMaxWidth, alignSelf: 'center' }}>
            <FeedScopeRail feedScope={feedScope} setFeedScope={setFeedScope} t={t} />
          </View>
        </View>
      )}

      <EdgeGlass
        edge="top"
        height={headerHeight}
        backdropStyle={glassOpacityStyle}
        style={{ zIndex: 10 }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: feedMaxWidth,
            alignSelf: 'center',
            paddingTop: insets.top + (layout.isDesktop ? 10 : 0),
            height: headerHeight,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: layout.gutter,
            paddingBottom: 6,
          }}
        >
          {/* The mark, then the name. The header is the one place the brand is
              always on screen, and it used to be the word alone. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 2 }}>
            <EchoWordmark height={22} />
            <Text style={[font.displayBlack, { color: colors.text, fontSize: fontSizes.heading, letterSpacing: tracking(-0.5) }]}>
              EchoX
            </Text>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <HeaderActionButton icon={Envelope} label="Messages" onPress={() => router.push('/messages')} />
            <HeaderActionButton
              icon={Bell}
              label={unreadNotifs > 0 ? `Notifications — ${unreadNotifs} unread` : 'Notifications'}
              onPress={() => router.push('/(tabs)/notifications')}
              badge={unreadNotifs}
            />

            {/* Making an echo is the one thing the header always offers: top right, same as every add. */}
            <View ref={composeTarget.ref} onLayout={composeTarget.onLayout}>
              <HeaderAddButton onPress={() => router.push('/create-post')} label="Compose new post" />
            </View>
          </View>
        </View>

      </EdgeGlass>

    </View>
  );
}

function EvolvingNowRail({ items }: { items: EvolutionGroup[] }) {
  const router = useRouter();
  const { colors, font, fontSizes } = useTheme();
  const layout = useResponsiveLayout();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: layout.gutter, gap: 10, paddingBottom: 2 }}
    >
      {items.map(item => {
        const summary = getTopPerspectiveSummary(item.perspectiveCounts);
        return (
          <Pressable
            key={item.rootId}
            onPress={() => {
              track('evolving_rail_opened', { root_id: item.rootId, branch_count: item.branchCount });
              router.push({ pathname: '/evolution/[rootId]', params: { rootId: item.rootId } });
            }}
          >
            <View style={{ width: 252, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.surface }}>
              <LinearGradient
                colors={[`${colors.accent}38`, `${colors.accent}0F`, 'transparent']}
                start={{ x: 0, y: 0 }}
                end={{ x: 0.9, y: 1 }}
                style={StyleSheet.absoluteFill as any}
                pointerEvents="none"
              />
              <View style={{ padding: 15 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 9 }}>
                  <GitBranch color={colors.accent} size={ICON_SIZE.xs} weight="fill" />
                  <Text style={[font.bodySemibold, { color: colors.accent, fontSize: fontSizes.meta }]}>
                    {item.branchCount} {item.branchCount === 1 ? 'perspective' : 'perspectives'}
                  </Text>
                </View>
                <Text style={[font.display, { color: colors.text, fontSize: fontSizes.body, lineHeight: 21 }]} numberOfLines={2}>
                  {item.rootTitle || item.rootPrompt}
                </Text>
                <Text style={[font.bodyMedium, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 9 }]} numberOfLines={1}>
                  {summary || `${item.uniqueAuthors} people are adding angles`}
                </Text>
              </View>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
