import React, { useEffect, useMemo, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { useVoiceScreenActions } from '../../lib/voice/useVoiceScreenActions';
import { useVoiceScrollTarget } from '../../lib/voice/useVoiceScrollTarget';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { Brain, CaretRight, Play, UsersThree } from 'phosphor-react-native';
import { Image as ExpoImage } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { EdgeGlass } from '../../components/ui/EdgeGlass';
import { SearchBar } from '../../components/feed/SearchBar';
import { TabHeader } from '../../components/ui/TabHeader';
import { Avatar } from '../../components/ui/Avatar';
import { UserRow } from '../../components/feed/UserRow';
import { FeedCard } from '../../components/feed/FeedCard';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { EmptyState } from '../../components/common/EmptyState';
import { useAppStore } from '../../store/useAppStore';
import { useTheme } from '../../lib/ui/theme';
import { useTracking } from '../../lib/ui/tracking';
import { useI18n, ttx } from '../../lib/i18n/i18n';
import { useFeed } from '../../hooks/useFeed';
import { buildSearchBuckets, deriveTopicFeed, groupDiscovery, normalizeTopic } from '../../lib/feed/echoUX';
import { useRemoteSearch } from '../../hooks/queries/useSearch';
import { useSuggestedUsers } from '../../hooks/queries/useSuggestedUsers';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { track } from '../../lib/core/analytics';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { MINI_APP_CATALOG } from '../../lib/mini-apps/miniAppCatalog';
import { MiniAppIcon } from '../../components/mini-apps/MiniAppIcon';
import { WARM, TOPIC, ON_MEDIA } from '../../lib/ui/fixedColors';
import { useUserRefresh } from '../../hooks/useUserRefresh';

type SearchTab = 'all' | 'people' | 'echoes' | 'topics' | 'tools';


const CATEGORY_FALLBACKS = ['AI', 'Design', 'Productivity', 'Startups'];

/**
 * A topic's colour, chosen by what the topic IS rather than its list position
 * (position once put a CPU icon on "Video"). The tile used to pair it with a
 * stock icon in a tinted square, which made every tile look alike and gave the
 * unrecognised ones a sparkle, the stock "AI" mark (owner: "dull and AI made",
 * 2026-11-27). Tiles now show a photo from the topic, or set the hashtag itself
 * in type, and the colour only marks the "#".
 */
const TOPIC_COLORS: { match: RegExp; color: string }[] = [
  { match: /(^|\b)(ai|ml|llm|gpt|machine\s?learning|neural)/i, color: WARM.steel },
  { match: /(video|film|movie|reel|clip|cinema)/i, color: TOPIC.vermilion },
  { match: /(design|ux|ui|art|draw|illustrat)/i, color: WARM.terracotta },
  { match: /(code|coding|dev|program|software|engineer)/i, color: TOPIC.slate },
  { match: /(music|song|audio|beat|sound)/i, color: WARM.plum },
  { match: /(photo|camera|picture|shot)/i, color: TOPIC.moss },
  { match: /(book|read|writ|story|poem)/i, color: TOPIC.straw },
  { match: /(game|gaming|play)/i, color: WARM.heather },
  { match: /(startup|founder|business|money|finance)/i, color: WARM.plum },
  { match: /(productiv|habit|focus|growth|goal)/i, color: WARM.olive },
];

const NEUTRAL_TOPIC_PALETTE = [WARM.steel, WARM.terracotta, WARM.olive, WARM.plum, WARM.heather];

function topicColor(topic: string) {
  const hit = TOPIC_COLORS.find(entry => entry.match.test(topic));
  if (hit) return hit.color;
  // Hash rather than index: an unrecognised topic keeps the same colour when
  // the feed reorders it, instead of changing hue on every refresh.
  let hash = 0;
  for (let i = 0; i < topic.length; i += 1) hash = (hash * 31 + topic.charCodeAt(i)) >>> 0;
  return NEUTRAL_TOPIC_PALETTE[hash % NEUTRAL_TOPIC_PALETTE.length];
}

/** Hashtags arrive in whatever case the author typed, so "ai" rendered as "Ai". */
const TOPIC_INITIALISMS = new Set(['ai', 'ui', 'ux', 'ml', 'api', 'diy', 'ceo', 'nba', 'nfl', 'vr', 'ar']);
function formatTopicLabel(topic: string) {
  if (TOPIC_INITIALISMS.has(topic.toLowerCase())) return topic.toUpperCase();
  return topic.charAt(0).toUpperCase() + topic.slice(1);
}

const SEARCH_TABS: SearchTab[] = ['all', 'people', 'echoes', 'topics', 'tools'];

const HEADER_SEARCH_HEIGHT = 52;
const HEADER_TITLE_GAP = 12;
const HEADER_BOTTOM_PAD = 14;
/**
 * How far the header's fade reaches into the page; both lists start below it.
 * The default 36, plus a section's own top margin, left about 70pt of empty
 * page between the search field and the first row (iPhone, 2026-11-27). The bar
 * itself is solid now, so a short fade is enough to soften its edge.
 */
const EXPLORE_FADE = 20;

export default function SearchScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ q?: string }>();
  const [query, setQuery] = useState(typeof params.q === 'string' ? params.q : '');
  const [activeTab, setActiveTab] = useState<SearchTab>('all');
  const recentSearches = useAppStore(s => s.recentSearches);
  const setRecentSearches = useAppStore(s => s.setRecentSearches);
  const users = useAppStore(s => s.users);
  const interests = useAppStore(s => s.interests);
  const followingIds = useAppStore(s => s.followingIds);
  const { colors, radius, font } = useTheme();
  const { t } = useI18n();
  const layout = useResponsiveLayout();
  const { data: feed = [], refetch: refetchFeed } = useFeed();
  const { refreshing: pulling, onRefresh: onPull } = useUserRefresh(refetchFeed);

  // Scroll and refresh by voice. postAction is deliberately absent: this is a
  // results list, not a pager, so "this post" has no single answer here and
  // guessing one is how you act on something the user cannot see.
  const voiceList = useVoiceScrollTarget();
  useVoiceScreenActions({
    scroll: voiceList.scroll,
    refresh: () => { void refetchFeed(); },
  });
  const remote = isSupabaseRemote();
  const [debouncedQuery, setDebouncedQuery] = useState(query);

  useEffect(() => {
    if (typeof params.q === 'string' && params.q !== query) {
      setQuery(params.q);
      setActiveTab(params.q.startsWith('#') ? 'topics' : 'all');
    }
    
  }, [params.q, query]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    const t = setTimeout(() => {
      const next = [q, ...recentSearches.filter(r => r !== q)].slice(0, 10);
      setRecentSearches(next);
      track('search_executed', { length: q.length, has_hashtag: q.startsWith('#') });
    }, 800);
    return () => clearTimeout(t);
  }, [query, recentSearches, setRecentSearches]);

  const { data: remoteResults } = useRemoteSearch(debouncedQuery);
  const isSearching = query.trim().length > 0;
  const normalizedQuery = query.trim().replace(/^#/, '').toLowerCase();
  const searchBuckets = useMemo(
    () => remote && remoteResults
      ? remoteResults
      : buildSearchBuckets(feed, users, query),
    [feed, query, users, remote, remoteResults],
  );
  const toolMatches = useMemo(() => {
    if (!normalizedQuery) return [];
    return MINI_APP_CATALOG.filter(app =>
      app.name.toLowerCase().includes(normalizedQuery) ||
      app.description.toLowerCase().includes(normalizedQuery) ||
      app.id.includes(normalizedQuery),
    ).slice(0, 8);
  }, [normalizedQuery]);
  const topics = useMemo(() => deriveTopicFeed(feed), [feed]);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const discovery = useMemo(() => groupDiscovery(feed, interests, followingIds), [feed, followingIds, interests]);
  const { data: remoteSuggested } = useSuggestedUsers();
  const suggestedUsers = (remote ? (remoteSuggested ?? []) : users).slice(0, layout.isWide ? 6 : 4);
  const topTopics: { topic: string; count: number; cover?: string }[] = topics.length > 0 ? topics : CATEGORY_FALLBACKS.map(label => ({ topic: label, count: 0 }));
  // Derived from the pieces the header actually contains rather than guessed.
  // The old constants (112, or 86 on desktop) were smaller than their own
  // content — ~130pt of title plus a 52pt search field inside a 112pt box with
  // overflow:'hidden' — so the search bar was clipped along its bottom edge on
  // every platform. onLayout then corrects the estimate, which matters when
  // Dynamic Type grows the title beyond its nominal line height.
  const headerTopPad = insets.top + (layout.isDesktop ? 14 : 10);
  const headerTitleLine = layout.isPhone ? 38 : 44;
  const estimatedHeaderHeight = headerTopPad + headerTitleLine + HEADER_TITLE_GAP + HEADER_SEARCH_HEIGHT + HEADER_BOTTOM_PAD;
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const headerHeight = measuredHeaderHeight || estimatedHeaderHeight;
  // iPad is not `isDesktop` (that flag is web-only), so it was falling through
  // to the phone's 2-up grid and rendering ~660pt-wide tiles holding one glyph.
  const trendingColumns = layout.isDesktop ? 4 : layout.isWide ? 3 : 2;
  const tileGap = 10;
  const tileWidth = Math.floor((layout.wideContentWidth - layout.gutter * 2 - tileGap * (trendingColumns - 1)) / trendingColumns);
  const hasAnyResult = searchBuckets.userMatches.length > 0 ||
    searchBuckets.echoMatches.length > 0 ||
    searchBuckets.topicMatches.length > 0 ||
    toolMatches.length > 0;

  const { width: windowWidth } = useWindowDimensions();
  const gridGap = 6;
  const gridColumns = layout.isDesktop ? 4 : 2;
  const gridContainerWidth = layout.isWide ? layout.wideContentWidth - (layout.gutter * 2) : windowWidth - (layout.gutter * 2);
  const gridTileWidth = (gridContainerWidth - (gridGap * (gridColumns - 1))) / gridColumns;

  const masonryColumns = useMemo(() => {
    const cols: any[][] = Array.from({ length: gridColumns }, () => []);
    [...feed]
      .sort((a, b) => (b.likes + b.repostCount + b.commentCount) - (a.likes + a.repostCount + a.commentCount))
      .slice(0, 30)
      .forEach((item, index) => {
        cols[index % gridColumns].push(item);
      });
    return cols;
  }, [feed, gridColumns]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {isSearching ? (
        <SearchResults
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          colors={colors}
          radius={radius}
          font={font}
          layout={layout}
          headerHeight={headerHeight}
          query={query}
          hasAnyResult={hasAnyResult}
          userMatches={searchBuckets.userMatches}
          echoMatches={searchBuckets.echoMatches}
          topicMatches={searchBuckets.topicMatches}
          toolMatches={toolMatches}
          router={router}
          setQuery={setQuery}
        />
      ) : (
        <ScrollView
          ref={voiceList.ref as never}
          onScroll={voiceList.onScroll}
          onLayout={voiceList.onLayout}
          scrollEventThrottle={64}
          showsVerticalScrollIndicator={false}
          // Start below the glass header's fade, not inside it: content at rest
          // under the fade renders blurred (2026-09-30 audit).
          contentContainerStyle={{ paddingTop: headerHeight + EXPLORE_FADE, paddingBottom: layout.bottomChromePadding }}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={onPull}
              tintColor={colors.accent}
              colors={[colors.accent]}
            />
          }
        >
          <View style={layout.wideContentStyle}>
            {recentSearches.length > 0 && (
              <View style={{ marginBottom: 16 }}>
                <SectionHeader first label={t('explore.recent')} actionLabel={t('explore.clear')} onAction={() => setRecentSearches([])} />
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: layout.gutter, gap: 8, paddingBottom: 2 }}
                >
                  {recentSearches.slice(0, 8).map(item => (
                    <PillButton key={item} label={item} onPress={() => setQuery(item)} />
                  ))}
                </ScrollView>
              </View>
            )}

            <SectionHeader first={recentSearches.length === 0} label={t('explore.browseTopics')} />
            <View style={{ paddingHorizontal: layout.gutter, flexDirection: 'row', flexWrap: 'wrap', gap: tileGap, marginBottom: 18 }}>
              {topTopics.slice(0, 8).map(item => (
                <TopicTile
                  key={item.topic}
                  label={formatTopicLabel(item.topic)}
                  count={item.count}
                  color={topicColor(item.topic)}
                  cover={item.cover}
                  width={tileWidth}
                  onPress={() => setQuery(item.topic)}
                />
              ))}
            </View>

            {remote && (
              <View style={{ paddingHorizontal: layout.gutter, marginBottom: 30 }}>
                <ActionRow
                  icon={<Brain color={colors.accent} size={ICON_SIZE.md} weight="bold" />}
                  title={t('explore.thinkingPartners')}
                  subtitle={t('explore.thinkingPartnersSub')}
                  onPress={() => router.push('/thinking-partners' as Href)}
                />
              </View>
            )}

            {suggestedUsers.length > 0 && (
              <>
                <SectionHeader label={t('explore.peopleToStart')} />
                <View style={{ paddingHorizontal: layout.gutter, marginBottom: 36 }}>
                  {suggestedUsers.map(user => (
                    <UserRow key={user.id} user={user} onPress={() => router.push(`/user/${user.id}`)} showFollowButton />
                  ))}
                </View>
              </>
            )}

            {feed.length > 0 && (
              <View style={{ marginTop: 12 }}>
                <SectionHeader label="Explore Posts" />
                <View style={{ 
                  flexDirection: 'row', 
                  gap: gridGap, 
                  paddingHorizontal: layout.gutter, 
                  paddingBottom: 20 
                }}>
                  {masonryColumns.map((col, colIndex) => (
                    <View key={`col-${colIndex}`} style={{ flex: 1, gap: gridGap }}>
                      {col.map(item => (
                        <ExploreGridTile key={item.id} item={item} width={gridTileWidth} onPress={() => router.push(`/thread/${item.id}`)} />
                      ))}
                    </View>
                  ))}
                </View>
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {/* Screen chrome, not an object: a GlassPanel at borderRadius 0 draws a
       * border and a bevel on a bar whose other three sides are off-screen, so
       * it read as a slab with a hard line under it. EdgeGlass fades the blur
       * out into the content instead — the tab bar and home header do the same. */}
      <EdgeGlass edge="top" height={headerHeight} fadeLength={EXPLORE_FADE} style={{ zIndex: 10 }}>
          <View
            onLayout={event => {
              const next = Math.ceil(event.nativeEvent.layout.height);
              if (next > 0 && Math.abs(next - headerHeight) > 1) setMeasuredHeaderHeight(next);
            }}
            style={[layout.wideContentStyle, { paddingTop: headerTopPad, paddingHorizontal: layout.gutter, paddingBottom: HEADER_BOTTOM_PAD }]}
          >
            <TabHeader title={t('nav.explore')} marginBottom={HEADER_TITLE_GAP} />
            <SearchBar value={query} onChangeText={setQuery} placeholder={t('explore.searchPlaceholder')} />
          </View>
          {/* Was backgroundColor:'transparent' — an invisible divider, so the
              glass simply stopped dead against the page and read as a seam. */}
      </EdgeGlass>
    </View>
  );
}

function SearchResults({
  activeTab,
  setActiveTab,
  colors,
  radius,
  font,
  layout,
  headerHeight,
  query,
  hasAnyResult,
  userMatches,
  echoMatches,
  topicMatches,
  toolMatches,
  router,
  setQuery,
}: {
  activeTab: SearchTab;
  setActiveTab: (tab: SearchTab) => void;
  colors: any;
  radius: any;
  font: any;
  layout: ReturnType<typeof useResponsiveLayout>;
  headerHeight: number;
  query: string;
  hasAnyResult: boolean;
  userMatches: any[];
  echoMatches: any[];
  topicMatches: { topic: string; count: number }[];
  toolMatches: typeof MINI_APP_CATALOG;
  router: ReturnType<typeof useRouter>;
  setQuery: (value: string) => void;
}) {
  const { t } = useI18n();
  const tabCount: Record<SearchTab, number | undefined> = {
    all: undefined,
    people: userMatches.length,
    echoes: echoMatches.length,
    topics: topicMatches.length,
    tools: toolMatches.length,
  };

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      // Without this the first tap on a result only dismissed the keyboard, so
      // every result needed two taps while typing (2026-09-30 audit).
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[layout.wideContentStyle, {
        // Below the glass header's fade: the result chips used to sit inside it
        // and render as unreadable smudges.
        paddingTop: headerHeight + EXPLORE_FADE + 4,
        paddingHorizontal: layout.gutter,
        paddingBottom: layout.bottomChromePadding,
      }]}
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 14 }}>
        {SEARCH_TABS.map(tab => {
          const selected = activeTab === tab;
          return (
            <AnimatedPressable
              key={tab}
              onPress={() => setActiveTab(tab)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
            >
              {/* Layout on an inner View: on the Pressable, minHeight was dropped
                  in release builds and the chips rendered ~19pt tall. */}
              <View
                style={{
                  minHeight: 36,
                  paddingHorizontal: 14,
                  borderRadius: 999,
                  backgroundColor: selected ? colors.accent : colors.surface,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: selected ? colors.accent : colors.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: selected ? colors.onAccent : colors.textSecondary, fontSize: 13, ...font.bodySemibold, textTransform: 'capitalize' }}>
                  {(tab === 'all' ? t('notif.filterAll') : tab === 'people' ? t('explore.people') : tab === 'echoes' ? t('explore.echoes') : tab === 'topics' ? t('explore.topics') : t('explore.tools'))}{tabCount[tab] !== undefined ? ` ${tabCount[tab]}` : ''}
                </Text>
              </View>
            </AnimatedPressable>
          );
        })}
      </ScrollView>

      {!hasAnyResult ? (
        <EmptyCopy
          title={t('explore.noMatches')}
          subtitle={t('explore.noMatchesSub', { query: query.trim() })}
        />
      ) : null}

      {(activeTab === 'all' || activeTab === 'people') && userMatches.length > 0 && (
        <ResultSection label={t('explore.people')}>
          {userMatches.slice(0, activeTab === 'all' ? 4 : 24).map(user => (
            <UserRow key={user.id} user={user} onPress={() => router.push(`/user/${user.id}`)} showFollowButton />
          ))}
        </ResultSection>
      )}

      {(activeTab === 'all' || activeTab === 'topics') && topicMatches.length > 0 && (
        <ResultSection label={t('explore.topics')}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {topicMatches.slice(0, activeTab === 'all' ? 8 : 24).map(item => (
              <AnimatedPressable
                key={item.topic}
                onPress={() => setQuery(`#${normalizeTopic(item.topic)}`)}
                style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}
              >
                <Text style={[font.bodyBold, { color: colors.text, fontSize: 13 }]}>#{item.topic}</Text>
                <Text style={[font.body, { color: colors.textMuted, fontSize: 11, marginTop: 2 }]}>
                  {item.count} {item.count === 1 ? 'post' : 'posts'}
                </Text>
              </AnimatedPressable>
            ))}
          </View>
        </ResultSection>
      )}

      {(activeTab === 'all' || activeTab === 'tools') && toolMatches.length > 0 && (
        <ResultSection label={t('explore.tools')}>
          <View style={{ gap: 10 }}>
            {toolMatches.map(tool => (
              <ActionRow
                key={tool.id}
                icon={<MiniAppIcon id={tool.id} color={tool.color} size={34} />}
                title={tool.name}
                subtitle={tool.description}
                onPress={() => router.push(tool.route)}
              />
            ))}
          </View>
        </ResultSection>
      )}

      {(activeTab === 'all' || activeTab === 'echoes') && echoMatches.length > 0 && (
        <ResultSection label={activeTab === 'echoes' ? t('explore.echoes') : t('explore.bestMatches')}>
          {echoMatches.slice(0, activeTab === 'all' ? 8 : 24).map((item, index) => (
            <FeedCard key={item.id} item={item} index={index} onPress={() => router.push(`/thread/${item.id}`)} />
          ))}
        </ResultSection>
      )}

      {activeTab !== 'all' && tabCount[activeTab] === 0 ? (
        <EmptyCopy title={t('explore.noFound')} subtitle={t('explore.broaden')} />
      ) : null}
    </ScrollView>
  );
}

function TopicTile({
  label,
  count,
  color,
  cover,
  width,
  onPress,
}: {
  label: string;
  count: number;
  color: string;
  cover?: string;
  width: number;
  onPress: () => void;
}) {
  const { colors, font, fontSizes } = useTheme();
  const { t } = useI18n();
  const [coverFailed, setCoverFailed] = useState(false);
  // Only the four built-in names are translated: other labels are real topics
  // people wrote, which must show as written.
  const shownLabel = CATEGORY_FALLBACKS.includes(label) ? ttx(label) : label;
  const countLabel = count > 0 ? `${count} ${count === 1 ? 'post' : 'posts'}` : t('explore.startExploring');
  const photo = cover && !coverFailed ? cover : undefined;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`#${shownLabel}, ${countLabel}`}
      style={({ pressed }) => ({ width, transform: [{ scale: pressed ? 0.97 : 1 }] })}
    >
      <View style={{
        height: 112,
        borderRadius: 18,
        overflow: 'hidden',
        backgroundColor: colors.surface,
        borderWidth: photo ? 0 : StyleSheet.hairlineWidth,
        borderColor: colors.border,
        padding: 14,
        justifyContent: 'flex-end',
      }}>
        {photo ? (
          <>
            <ExpoImage
              source={{ uri: photo }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              recyclingKey={photo}
              transition={150}
              onError={() => setCoverFailed(true)}
            />
            <LinearGradient
              colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0.72)']}
              locations={[0, 0.4, 1]}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          </>
        ) : (
          // No photo under this topic yet: the hashtag itself is the picture.
          <Text
            style={[font.display, { position: 'absolute', top: 4, right: 12, color, fontSize: 64, lineHeight: 72, opacity: 0.9 }]}
            maxFontSizeMultiplier={1}
            accessible={false}
          >
            #
          </Text>
        )}
        <Text
          style={[font.display, { color: photo ? ON_MEDIA : colors.text, fontSize: fontSizes.body + 1 }]}
          numberOfLines={1}
        >
          {photo ? `#${shownLabel}` : shownLabel}
        </Text>
        <Text style={[font.body, { color: photo ? 'rgba(255,255,255,0.82)' : colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={1}>
          {countLabel}
        </Text>
      </View>
    </Pressable>
  );
}


function SectionHeader({ label, actionLabel, onAction, first = false }: { label: string; actionLabel?: string; onAction?: () => void; first?: boolean }) {
  const tracking = useTracking();
  const { colors, font, fontSizes } = useTheme();
  return (
    <View style={{ paddingHorizontal: 16, marginTop: first ? 4 : 20, marginBottom: 12, flexDirection: 'row', alignItems: 'center' }}>
      <Text style={[font.bodySemibold, { color: colors.textMuted, fontSize: fontSizes.meta, letterSpacing: tracking(1.4), textTransform: 'uppercase', flex: 1 }]}>
        {label}
      </Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <Text style={[font.bodySemibold, { color: colors.accent, fontSize: fontSizes.meta }]}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ResultSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <SectionHeader label={label} />
      {children}
    </View>
  );
}

function ActionRow({ icon, title, subtitle, onPress }: { icon: React.ReactNode; title: string; subtitle: string; onPress: () => void }) {
  const { colors, font, fontSizes } = useTheme();
  return (
    <AnimatedPressable onPress={onPress}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
        <View style={{ width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.accent}18` }}>
          {icon}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]} numberOfLines={1}>{title}</Text>
          <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={1}>{subtitle}</Text>
        </View>
        <CaretRight color={colors.textMuted} size={ICON_SIZE.sm} />
      </View>
    </AnimatedPressable>
  );
}

function PillButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors, font, fontSizes } = useTheme();
  return (
    <AnimatedPressable
      onPress={onPress}
      style={{ paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}
    >
      <Text style={[font.bodySemibold, { color: colors.textSecondary, fontSize: fontSizes.meta }]} numberOfLines={1}>
        {label}
      </Text>
    </AnimatedPressable>
  );
}

/**
 * A video in the explore grid — a still tile, not a player.
 *
 * The grid used to mount a real VideoPreview per tile. Because none of them
 * passed echoId, every one decided it was the active video, so opening Explore
 * started every visible video at once and their audio played over each other.
 *
 * Nothing here can play: no player is mounted at all, which is a stronger
 * guarantee than a paused one and costs no video decoders — Android has a small
 * fixed number of those, and a grid can exhaust them. Tapping the tile opens
 * the echo, which is where playback belongs.
 *
 * Echo does not store a poster frame for uploaded video, so this is a styled
 * placeholder rather than a still from the video itself. Real thumbnails need
 * generating at upload time.
 */
function ExploreVideoTile({ item, width, height, colors }: { item: any; width: number; height: number; colors: any }) {
  const tint = item.avatarColor || colors.accent;
  return (
    <View
      style={{ width, height, backgroundColor: colors.surface }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Video by ${item.username}. Open to play.`}
    >
      <LinearGradient
        colors={[`${tint}55`, `${tint}18`, 'transparent']}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill as any}
        pointerEvents="none"
      />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(0,0,0,0.45)',
          }}
        >
          <Play size={ICON_SIZE.md} color={ON_MEDIA} weight="fill" />
        </View>
      </View>
    </View>
  );
}

function ExploreGridTile({ item, width, onPress }: { item: any; width: number; onPress: () => void }) {
  const { colors, font, radius, fontSizes } = useTheme();
  
  const isVideo = item.postType === 'video' && !!item.videoUri;
  const isPhoto = !!item.mediaUris?.[0];
  const hasMedia = isVideo || isPhoto;
  
  const mediaUri = item.mediaUris?.[0];
  const tint = item.avatarColor || colors.accent;
  
  
  // One tile shape for every card. Height used to come from
  // `item.id.length % 2`, so whether a tile was tall depended on the parity
  // of a UUID's length — visually random, and it left the masonry columns
  // ragged because the round-robin fill assumes equal heights. A single 4:5
  // ratio makes the columns line up and the page read as a grid.
  const isTall = false;
  const height = width * 1.25;

  return (
    <AnimatedPressable onPress={onPress} style={{ width, height, marginBottom: 20 }}>
      <View style={{ width, height, backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' }}>
        {hasMedia ? (
          <>
            {isVideo ? (
              <ExploreVideoTile item={item} width={width} height={height} colors={colors} />
            ) : (
              <ExpoImage source={{ uri: mediaUri }} style={{ width, height }} contentFit="cover" cachePolicy="memory-disk" />
            )}
            <LinearGradient colors={['transparent', 'rgba(0,0,0,0.7)']} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: height * 0.5 }} pointerEvents="none" />
          </>
        ) : (
          <>
            <LinearGradient colors={[`${tint}50`, `${tint}14`, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill as any} pointerEvents="none" />
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 12 }}>
              <Text style={[font.display, { color: colors.text, fontSize: fontSizes.label, lineHeight: 19, textAlign: 'center', marginBottom: 4 }]} numberOfLines={isTall ? 3 : 2}>
                {item.editorialTitle || item.prompt}
              </Text>
              {!!item.response && (
                <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.caption, lineHeight: 16, textAlign: 'center' }]} numberOfLines={isTall ? 3 : 2}>
                  {item.response}
                </Text>
              )}
            </View>
          </>
        )}

        <View style={{ position: 'absolute', bottom: 8, left: 8, right: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <Avatar name={item.username} url={item.avatarUrl} color={item.avatarColor} size={18} />
            <Text style={[font.bodySemibold, { color: hasMedia ? ON_MEDIA : colors.text, fontSize: fontSizes.caption }]} numberOfLines={1}>
              {item.username}
            </Text>
          </View>
          <Text style={[font.bodyBold, { color: mediaUri ? 'rgba(255,255,255,0.85)' : colors.textMuted, fontSize: fontSizes.caption }]}>
            {item.likes}
          </Text>
        </View>
      </View>
    </AnimatedPressable>
  );
}

function EmptyCopy({ title, subtitle }: { title: string; subtitle: string }) {
  const { colors } = useTheme();
  return (
    <EmptyState
      icon={<UsersThree color={colors.accent} size={30} weight="bold" />}
      title={title}
      subtitle={subtitle}
    />
  );
}
