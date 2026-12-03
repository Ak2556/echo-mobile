import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VideoProbeOverlay } from '../../components/dev/VideoProbeOverlay';
import { View, Text, Pressable, RefreshControl, FlatList, Platform, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { fetchRemoteEchoById } from '../../lib/supabaseEchoApi';
import { FlowCard } from '../../components/feed/FlowCard';
import { useActiveVideoStore } from '../../store/useActiveVideoStore';
import { warmIdsAround, posterPrefetchIds } from '../../lib/feed/videoWarm';
import { loadVideoPoster } from '../../lib/media/videoPoster';
import { getDeviceTier } from '../../lib/ui/deviceTier';
import { useInfiniteVideoFeed, type FlowSort } from '../../hooks/useFeed';
import { useI18n } from '../../lib/i18n/i18n';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { useTabBarScrollEvent } from '../../lib/ui/tabBarCollapse';
import { reverbColumnWidth } from '../../lib/media/reverbColumn';
import { useTheme } from '../../lib/ui/theme';
import { ON_MEDIA, STAGE } from '../../lib/ui/fixedColors';
import { useUserRefresh } from '../../hooks/useUserRefresh';

// Trending | New, centred over the video like the rest of Flow's chrome. Layout
// sits on inner Views: box props on a Pressable drop out in release builds.
// White over video; theme colours while loading or empty, when the screen
// behind them is the theme background (white in light mode).
function FlowSortTabs({ sort, onChange, top, overVideo }: { sort: FlowSort; onChange: (s: FlowSort) => void; top: number; overVideo: boolean }) {
  const { t } = useI18n();
  const { font, colors, fontSizes } = useTheme();
  const on = overVideo ? ON_MEDIA : colors.text;
  const off = overVideo ? 'rgba(255,255,255,0.6)' : colors.textMuted;
  const tabs: { key: FlowSort; label: string }[] = [
    { key: 'trending', label: t('home.trending') },
    { key: 'new', label: t('common.new') },
  ];
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top, left: 0, right: 0, alignItems: 'center', zIndex: 5 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {tabs.map(tab => {
          const active = sort === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => onChange(tab.key)}
              hitSlop={8}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={tab.label}
            >
              <View style={{ paddingHorizontal: 12, paddingVertical: 6, alignItems: 'center' }}>
                <Text
                  style={[font.bodySemibold, {
                    color: active ? on : off,
                    fontSize: fontSizes.body,
                    textShadowColor: overVideo ? 'rgba(0,0,0,0.5)' : 'transparent',
                    textShadowRadius: 6,
                    textShadowOffset: { width: 0, height: 1 },
                  }]}
                >
                  {tab.label}
                </Text>
                <View style={{ marginTop: 4, width: 18, height: 2.5, borderRadius: 2, backgroundColor: active ? on : 'transparent' }} />
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function WatchScreen() {
  const router = useRouter();
  const [sort, setSort] = useState<FlowSort>('trending');
  const {
    data: feedData,
    isLoading,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteVideoFeed(sort);
  const { refreshing: pulling, onRefresh: onPull } = useUserRefresh(refetch);
  
  // A tap on a friend's "just posted" notification lands here with that video's
  // id (lib/notifications/tapTarget.ts): it plays first, and the feed follows.
  const { echoId } = useLocalSearchParams<{ echoId?: string }>();
  const pinnedId = typeof echoId === 'string' && echoId ? echoId : undefined;
  const { data: pinnedItem } = useQuery({
    queryKey: ['echo', pinnedId],
    queryFn: () => fetchRemoteEchoById(pinnedId!),
    enabled: !!pinnedId,
    staleTime: 60_000,
  });
  const baseFeed = feedData?.pages.flat() ?? [];
  const feed = pinnedItem && pinnedItem.postType === 'video'
    ? [pinnedItem, ...baseFeed.filter(entry => entry.id !== pinnedItem.id)]
    : baseFeed;
  const listRef = useRef<any>(null);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();

  // One page is exactly the list's own height. Cards were sized from the window height and the snapping
  // used it too, but the list itself can be a few points taller or shorter than the window (system bars,
  // edge to edge), so each page ended up off the snap point and the list nudged back: the bounce on
  // Android. Measuring the list and using that for the cards, the snap and the offsets keeps them equal.
  const [listHeight, setListHeight] = useState(0);
  const pageHeight = listHeight > 0 ? listHeight : layout.height;
  const onListLayout = useCallback((e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    setListHeight(prev => (Math.abs(prev - h) < 1 ? prev : h));
  }, []);
  // The tab pill gets a little smaller as the videos are paged down and returns on the way back up.
  const onListScroll = useTabBarScrollEvent();

  const setActiveEchoId = useActiveVideoStore(s => s.setActiveEchoId);
  const setWarmEchoIds = useActiveVideoStore(s => s.setWarmEchoIds);

  // Which card was on screen when we left. Needed because focus cannot ask the
  // list what is visible, and the list will not volunteer it again — see below.
  const lastActiveIdRef = useRef<string | null>(null);
  // Read inside the focus effect without making the feed a dependency: adding
  // it there would re-run the effect on every refetch, and the cleanup would
  // null the active video mid-scroll.
  const feedRef = useRef(feed);
  feedRef.current = feed;

  // Back to the top when a different video is asked for, so it is the one on screen.
  useEffect(() => {
    if (pinnedItem?.id) listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [pinnedItem?.id]);

  // The id is for one arrival. Leaving the tab drops it, or Flow would put the
  // same video first every time the person came back.
  const pinnedIdRef = useRef(pinnedId);
  pinnedIdRef.current = pinnedId;
  useFocusEffect(
    useCallback(() => () => {
      if (pinnedIdRef.current) router.setParams({ echoId: undefined });
    }, [router]),
  );

  // Get the neighbours ready before the viewer reaches them: warm players for the cards either
  // side of the active one, and the still frames of the next few, so a swipe lands on a loaded card.
  // Debounced: a fast fling passes many cards, and warming each one it crosses would build and
  // drop a player per card. Only the card the viewer settles on is worth preparing around.
  const prepareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prepareAround = (activeId: string) => {
    if (prepareTimerRef.current) clearTimeout(prepareTimerRef.current);
    prepareTimerRef.current = setTimeout(() => {
      prepareTimerRef.current = null;
      const ids = feedRef.current.map(entry => entry.id);
      const index = ids.indexOf(activeId);
      let tier: 'high' | 'mid' | 'low' = 'mid';
      try { tier = getDeviceTier(); } catch { /* unknown device stays on mid */ }
      setWarmEchoIds(warmIdsAround(ids, index, tier));
      for (const id of posterPrefetchIds(ids, index)) {
        const uri = feedRef.current.find(entry => entry.id === id)?.videoUri;
        if (uri && /^https?:\/\//i.test(uri)) void loadVideoPoster(uri);
      }
    }, 120);
  };
  useEffect(() => () => { if (prepareTimerRef.current) clearTimeout(prepareTimerRef.current); }, []);
  // New cards arriving (the next page) change what "next" is for the card on screen.
  useEffect(() => {
    if (lastActiveIdRef.current) prepareAround(lastActiveIdRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed.length]);

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: { item?: any }[] }) => {
    const first = viewableItems?.find((v) => v?.item?.id)?.item;
    if (first) {
      lastActiveIdRef.current = first.id;
      setActiveEchoId(first.id);
      prepareAround(first.id);
    } else {
      setActiveEchoId(null);
    }
  }).current;

  useFocusEffect(
    useCallback(() => {
      // Restoring on focus is not redundant with the viewability callback.
      // FlatList reports viewable items only when that set CHANGES, and coming
      // back to this tab changes nothing — the same card is still on screen.
      // So the id cleared on blur stayed null, no card was active, and
      // useVideoMountPolicy released the player. Tap-to-pause and the mute
      // button then toggled state against a player that no longer existed, and
      // both looked dead until the user happened to scroll.
      const remembered = lastActiveIdRef.current;
      // Only if it survived: a refetch while away can drop the card, and
      // activating a stale id would leave nothing playing. In that case the
      // item set really did change, so viewability fires on its own.
      if (remembered && feedRef.current.some(entry => entry.id === remembered)) {
        setActiveEchoId(remembered);
      }
      return () => {
        // Blur: clear active video so it doesn't block other screens.
        setActiveEchoId(null);
        setWarmEchoIds([]);
      };
    }, [setActiveEchoId, setWarmEchoIds])
  );

  // iPad held in landscape: each page is a 9:16 column centred on black, so a clip keeps its own
  // shape instead of being blown up across the window (lib/media/reverbColumn). Phones and upright
  // iPads: undefined, the full width as before.
  const columnWidth = reverbColumnWidth(layout.width, pageHeight, layout.verticalTabBar);

  const changeSort = (next: FlowSort) => {
    if (next === sort) {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
      return;
    }
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    setSort(next);
  };
  // Level with the mute button on each card (FlowCard: insets.top + 12, 40pt).
  const sortTabs = <FlowSortTabs sort={sort} onChange={changeSort} top={insets.top + 12} overVideo={feed.length > 0} />;

  if (isLoading && feed.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>{sortTabs}</View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        ref={listRef}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        data={feed}
        style={{ width: '100%', height: '100%' }}
        onLayout={onListLayout}
        onScroll={onListScroll}
        scrollEventThrottle={32}
        // iOS pages natively. On Android pagingEnabled and snapToInterval both snap, to two different
        // idea of a page, which is what made the list settle, jump and settle again.
        pagingEnabled={Platform.OS === 'ios'}
        snapToInterval={pageHeight}
        snapToAlignment="start"
        decelerationRate="fast"
        // One video per swipe: a hard fling no longer carries on through several.
        disableIntervalMomentum
        // Android 12+ stretches the content at the first and last card, which reads as a bounce on a pager.
        overScrollMode="never"
        getItemLayout={(_, index) => ({ length: pageHeight, offset: pageHeight * index, index })}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        removeClippedSubviews={false}
        extraData={columnWidth}
        renderItem={({ item, index }) => (
          // The same two views in every orientation, so turning the iPad re-lays the card out
          // instead of remounting it and its player. The outer one spans the list, so a swipe
          // on the black either side still pages.
          <View style={{ height: pageHeight, width: '100%', alignItems: 'center', backgroundColor: STAGE }}>
            <View style={{ height: pageHeight, width: columnWidth ?? '100%' }}>
              <FlowCard
                item={item}
                index={index}
                height={pageHeight}
                // The floating tab pill lies over the bottom of every page on phones and upright
                // iPads: end the video above it so none of the picture is hidden. Desktop has a
                // sidebar, and an iPad in landscape stands the pill on the left: nothing to clear,
                // and the full page height is what keeps the landscape column 9:16.
                clearTabBar={layout.navigationKind !== 'desktop-sidebar' && !layout.verticalTabBar}
              />
            </View>
          </View>
        )}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage) {
            void fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            onRefresh={onPull}
            tintColor={colors.accent}
            colors={[colors.accent]}
            progressViewOffset={insets.top + 20}
          />
        }
      />
      {sortTabs}
      <VideoProbeOverlay />
    </View>
  );
}
