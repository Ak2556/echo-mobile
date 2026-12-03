import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { openRoute } from '../../lib/routing/openRoute';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { ShareSheet } from '../common/ShareSheet';
import { ActionSheet, ActionItem } from '../common/ActionSheet';
import { RepostChoiceSheet } from './RepostChoiceSheet';
import { QuotedEchoCard } from './QuotedEchoCard';
import { tap } from '../../lib/ui/haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter, type Href } from 'expo-router';
import { MediaGrid } from './MediaGrid';
import { isPhotoCarousel } from '../../lib/media/carouselPage';
import { captionWithoutShownTags } from '../../lib/feed/captionTags';
import { ZoomableImageViewer } from '../ui/ZoomableImageViewer';
import { VideoPreview } from './VideoPreview';
import { VideoTile } from './VideoTile';
import { useQueryClient } from '@tanstack/react-query';
import { LinkifiedText } from './LinkifiedText';
import { ReactionBar } from './ReactionBar';
import { GlassChip } from '../ui/GlassChip';
import { GlassRow } from '../ui/GlassRow';

/**
 * The action row's geometry, named because the shader's refractive band is derived
 * from the radius and a stray number here changes how thick the glass looks.
 */
const ACTION_HEIGHT = 42;
const ACTION_RADIUS = 14;
import { AnimatedPressable } from '../ui/AnimatedPressable';
import { countLabel } from '../../lib/ui/a11yCount';
import { RankMark } from '../ranks/RankMark';
import { GestureCard, type GestureCardAction } from '../ui/GestureCard';
import { Avatar } from '../ui/Avatar';
import { showToast } from '../ui/Toast';
import { warmAvatarColor } from '../../lib/social/avatarPalette';
import { ChatCircle, BookmarkSimple, ArrowsClockwise, ShareNetwork, SealCheck, DotsThree, Flag, UserCircle, UserMinus, ChartBar, Question, PushPin, HeartStraight, Quotes, Trash } from 'phosphor-react-native';
import Animated, { useAnimatedRef, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { FeedItem, PerspectiveType, Poll } from '../../types/index';
import { useAppStore } from '../../store/useAppStore';
import { useTheme } from '../../lib/ui/theme';
import { useI18n, ttx } from '../../lib/i18n/i18n';
import { SpeakButton } from '../ui/SpeakButton';
import { MusicSticker } from './MusicSticker';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { recordRemoteEchoView, markNotInterested } from '../../lib/supabaseEchoApi';
import { useToggleRemoteBookmark, useToggleRemoteLike, useToggleRemoteRepost, useDeleteRemoteEcho } from '../../hooks/useSupabaseSocial';
import { useFollow } from '../../hooks/queries/useFollow';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { confirmAction } from '../../lib/ui/confirm';

interface FeedCardProps {
  item: FeedItem;
  index: number;
  onPress?: () => void;
  pinned?: boolean;
}

// Warm editorial palette (lib/social/avatarPalette.ts) — one hue per perspective.
const PERSPECTIVE_CHIP: Record<PerspectiveType, { verb: string; color: string; dimColor: string }> = {
  agree:     { verb: 'Builds on',  color: '#7A8B4E', dimColor: '#7A8B4E20' },
  challenge: { verb: 'Challenges', color: '#C65F3F', dimColor: '#C65F3F20' },
  reframe:   { verb: 'Reframes',   color: '#8B5E7D', dimColor: '#8B5E7D20' },
  story:     { verb: 'Story',      color: '#B08536', dimColor: '#B0853620' },
  evidence:  { verb: 'Cites',      color: '#4E7A8B', dimColor: '#4E7A8B20' },
  question:  { verb: 'Questions',  color: '#5E748B', dimColor: '#5E748B20' },
};

function getTimeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return `${Math.floor(days / 7)}w`;
}

const PollBar = React.memo(function PollBar({ pct }: { pct: number }) {
  const { colors } = useTheme();
  const width = useSharedValue(0);
  React.useEffect(() => {
    width.value = withTiming(pct, { duration: 500 });
  }, [pct, width]);
  const style = useAnimatedStyle(() => ({ width: `${width.value}%` as any }));
  return <Animated.View style={[{ height: '100%', borderRadius: 4, backgroundColor: colors.accent + '66' }, style]} />;
});

interface PollViewProps {
  poll: Poll;
  echoId: string;
  votePoll: (echoId: string, optionId: string) => void;
  colors: any;
  radius: any;
  fontSizes: any;
}

function PollView({ poll, echoId, votePoll, colors, radius, fontSizes }: PollViewProps) {
  const isExpired = poll.endsAt ? new Date(poll.endsAt) < new Date() : false;
  const hasVoted = !!poll.userVote || isExpired;

  const getTimeLeft = () => {
    if (!poll.endsAt) return null;
    const ms = new Date(poll.endsAt).getTime() - Date.now();
    if (ms <= 0) return 'Ended';
    const mins = Math.floor(ms / 60000);
    if (mins < 60) return `${mins}m left`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h left`;
    return `${Math.floor(hrs / 24)}d left`;
  };

  return (
    <View style={{ marginBottom: 12 }}>
      {poll.options.map(opt => {
        const pct = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
        const maxVotes = Math.max(...poll.options.map(o => o.votes));
        const isWinner = hasVoted && opt.votes === maxVotes && opt.votes > 0
          && poll.options.findIndex(o => o.votes === maxVotes) === poll.options.indexOf(opt);
        const isVoted = poll.userVote === opt.id;
        return (
          <Pressable
            key={opt.id}
            onPress={() => { if (!hasVoted) votePoll(echoId, opt.id); }}
            style={{
              marginBottom: 8, borderRadius: radius.md, overflow: 'hidden',
              borderWidth: 1.5,
              borderColor: isVoted ? colors.accent : isWinner ? colors.accent + '66' : colors.border,
              backgroundColor: colors.surfaceHover,
            }}
          >
            {hasVoted && <PollBar pct={pct} />}
            <View style={{ position: hasVoted ? 'absolute' : 'relative', inset: 0, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10 }}>
              <Text style={{ color: isVoted ? colors.accent : colors.text, fontWeight: isVoted ? '700' : '500', fontSize: fontSizes.body, flex: 1 }}>{opt.text}</Text>
              {hasVoted && <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginLeft: 8 }}>{pct}%</Text>}
            </View>
          </Pressable>
        );
      })}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <ChartBar color={colors.textMuted} size={ICON_SIZE.xs} />
        <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>
          {poll.totalVotes} vote{poll.totalVotes !== 1 ? 's' : ''}
          {getTimeLeft() ? ` · ${getTimeLeft()}` : ''}
        </Text>
      </View>
    </View>
  );
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
}

/**
 * One button of a card's action row.
 *
 * This used to be defined inside FeedCard. A component defined during a render is a new
 * component type on every render, so React threw away all six buttons (each a pressable,
 * a glass chip and an SVG icon) and built them again whenever the card re-rendered:
 * liking a post, for one, rebuilt the whole row. At module level it is one type, and React
 * updates the buttons in place.
 */
function ActionButton({
  label,
  icon,
  count,
  active,
  color,
  onPress,
  onLongPress,
  accessibilityLabel,
}: {
  label: string;
  icon: React.ReactNode;
  count?: number;
  active?: boolean;
  color?: string;
  onPress: (e: any) => void;
  onLongPress?: (e: any) => void;
  accessibilityLabel?: string;
}) {
  const { colors, font } = useTheme();
  const tint = color ?? colors.textMuted;
  return (
    <AnimatedPressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={{
        flex: 1,
        minWidth: 0,
        height: ACTION_HEIGHT,
        borderRadius: ACTION_RADIUS,
      }}
      depth="medium"
      fadeOnPress
      haptic={active ? 'medium' : 'light'}
      // Not 'hot'. These are 42pt controls, not card-sized surfaces, so the top
      // device tier is allowed the shader here and nowhere else in the card; see
      // the PerformanceMode doc in shared/lib/performance.
      performanceMode="control"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
    >
      {/* Static glass, not LiquidGlass: one live blur per button was the Home
          feed's scroll lag (components/ui/GlassChip.tsx has the numbers).
          Only an action that is on (liked, reposted, saved) gets the chip.
          Six boxed icons on every card was the heaviest thing in the feed
          (2026-11-27); off, an action is its icon alone. */}
      <GlassChip
        borderRadius={ACTION_RADIUS}
        tint={active ? tint : undefined}
        bare={!active}
        style={{ flex: 1 }}
        contentStyle={{
          flex: 1,
          paddingHorizontal: 8,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
        }}
      >
        {icon}
        {count !== undefined && count > 0 ? (
          <Text
            style={{
              color: active ? tint : colors.textSecondary,
              fontSize: 12.5,
              ...font.bodySemibold,
              fontVariant: ['tabular-nums'],
            }}
            numberOfLines={1}
          >
            {formatCount(count)}
          </Text>
        ) : null}
      </GlassChip>
    </AnimatedPressable>
  );
}

export const FeedCard = React.memo(function FeedCard({ item, index, onPress, pinned }: FeedCardProps) {
  const router = useRouter();
  const qc = useQueryClient();
  const remote = isSupabaseRemote();
  const remoteBm = useToggleRemoteBookmark();
  const remoteLike = useToggleRemoteLike();
  const remoteRp = useToggleRemoteRepost();
  const { colors, radius, fontSizes, font, showAvatars } = useTheme();
  const { t } = useI18n();
  // What "read aloud" speaks: the post's title + body.
  const readableText = [item.editorialTitle ?? item.prompt, item.authorNote ?? item.response]
    .filter(Boolean)
    .join('. ');
  // The chips under the media list the first few hashtags, so a caption that already ends in them
  // must not repeat them. Compact cards show no chips and keep the caption as written.
  const captionOf = (text: string | undefined) => (compactFeed ? text : captionWithoutShownTags(text, item.hashtags));
  const layout = useResponsiveLayout();
  // Hero media height: phones keep the fixed portrait-ish media; tablets scale
  // it with the now-full-width card so it stays a balanced ~5:4 shape, clamped
  // to a fraction of the screen height so a landscape card never grows taller
  // than the viewport.
  const heroHeight = layout.isTablet
    ? Math.round(Math.min((layout.width - 24) * 0.78, layout.height * 0.62))
    : 430;
  // One selector per value. This used to be `useAppStore()` with no selector, which
  // subscribes the card to the entire store: any write anywhere (a setting, a like on
  // another post) re-rendered every card on screen. Booleans for the per-post answers,
  // so a card re-renders only when its own answer changes.
  const toggleBookmark = useAppStore(s => s.toggleBookmark);
  const toggleRepost = useAppStore(s => s.toggleRepost);
  const toggleLike = useAppStore(s => s.toggleLike);
  const compactFeed = useAppStore(s => s.compactFeed);
  const showPreviewCards = useAppStore(s => s.showPreviewCards);
  const votePoll = useAppStore(s => s.votePoll);
  const deleteEcho = useAppStore(s => s.deleteEcho);
  const storeBookmarked = useAppStore(s => s.isBookmarked(item.id));
  const storeReposted = useAppStore(s => s.isReposted(item.id));
  const authorMuted = useAppStore(s => s.isMuted(item.userId));
  const currentUserId = useAppStore(s => s.userId);
  const { isFollowing: amFollowing, toggle: toggleFollowUser, pendingId: followPendingId } = useFollow();
  // Growth CTA: show "Follow" on a post only when it isn't yours and you don't
  // already follow the author. It disappears once followed.
  const showFollowCta = !!currentUserId && item.userId !== currentUserId && !amFollowing(item.userId);
  const bookmarked = remote ? item.isBookmarked : storeBookmarked;
  const reposted = remote ? item.isReposted : storeReposted;
  const [liked, setLiked] = useState(item.isLiked);
  const [likeCount, setLikeCount] = useState(item.likes);
  const [menuSheetOpen, setMenuSheetOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [repostSheetOpen, setRepostSheetOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  // The action row, so the card's own long press (share) steps aside for the buttons in it.
  const actionsRef = useAnimatedRef<View>();
  const toggleMute = useAppStore(s => s.toggleMute);
  const isMuted = useAppStore(s => s.isMuted);
  const notInterestedIds = useAppStore(s => s.notInterestedIds);
  const setNotInterestedIds = useAppStore(s => s.setNotInterestedIds);
  const feedFeedback = useAppStore(s => s.feedFeedback);
  const setFeedFeedback = useAppStore(s => s.setFeedFeedback);
  const deleteRemoteEchoMut = useDeleteRemoteEcho();

  useEffect(() => {
    setLiked(item.isLiked);
    setLikeCount(item.likes);
  }, [item.id, item.isLiked, item.likes]);

  // A photo post's thread page is the same photo, title and actions again, so
  // tapping the card shows the photo full screen instead of opening it.
  // A post that mixes photos and a video counts as a photo post: it has photos, and
  // its video is one more page of the same swipeable set.
  const isPhotoPost = (item.postType === 'photo' || !!item.mediaItems) && (item.mediaUris?.length ?? 0) > 0;
  // A video page of that set is a still frame; tapping it opens the clip in Watch,
  // as the tile of a plain video post does.
  const openClipInWatch = useCallback(
    () => openRoute({ pathname: '/(tabs)/watch', params: { echoId: item.id } } as Href),
    [item.id],
  );

  // Several photos are a row you swipe through, so the card's own horizontal
  // swipe (like / save) is switched off for them: one drag must not scroll the
  // photos and also like the post. The actions stay bound for screen readers
  // and are one tap away on the action row.
  // A mixed post counts its video as a page too (mediaItems is every page in order).
  const hasPhotoCarousel = isPhotoPost && isPhotoCarousel(item.mediaItems?.length ?? item.mediaUris?.length ?? 0);

  const handleMainPress = useCallback(() => {
    if (remote) void recordRemoteEchoView(item.id);
    if (isPhotoPost) {
      setPhotoOpen(true);
      return;
    }
    onPress?.();
  }, [remote, item.id, onPress, isPhotoPost]);

  const toggleBookmarkPress = () => {
    if (remote) {
      remoteBm.mutate({ echoId: item.id, bookmark: !bookmarked });
      showToast(!bookmarked ? t('feed.bookmarked') : t('feed.removedBookmark'), !bookmarked ? '🔖' : '');
      return;
    }
    toggleBookmark(item.id);
    qc.invalidateQueries({ queryKey: ['feed'] });
    showToast(!bookmarked ? t('feed.bookmarked') : t('feed.removedBookmark'), !bookmarked ? '🔖' : '');
  };

  const handleRepost = () => {
    if (remote) {
      remoteRp.mutate({ echoId: item.id, repost: !reposted });
      showToast(!reposted ? t('feed.reechoed') : t('feed.removedReecho'), !reposted ? '🔁' : '');
      return;
    }
    toggleRepost(item.id);
    showToast(!reposted ? t('feed.reechoed') : t('feed.removedReecho'), !reposted ? '🔁' : '');
  };

  const handleLikePress = () => {
    const next = !liked;
    setLiked(next);
    setLikeCount(c => next ? c + 1 : Math.max(0, c - 1));
    if (remote) {
      remoteLike.mutate(
        { echoId: item.id, like: next },
        {
          onError: () => {
            setLiked(!next);
            setLikeCount(c => next ? Math.max(0, c - 1) : c + 1);
          },
        }
      );
      return;
    }
    toggleLike(item.id);
    qc.invalidateQueries({ queryKey: ['feed'] });
  };

  const displayRepostCount = remote
    ? (item.repostCount || 0)
    : (item.repostCount || 0) + (reposted ? 1 : 0);

  const handleNativeShare = async () => {
    setShareOpen(true);
  };

  // Who liked this post: reached by holding the heart and from the post menu, so the list
  // is never behind a gesture alone. Anyone who can see a post can see its likes (RLS on
  // echo_likes follows the post), so this is not limited to the author.
  const openLikers = () => router.push(`/likes/${item.id}` as never);

  // Gestures on the card body. Each one is also published to the screen-reader
  // rotor by GestureCard, so nothing here is reachable only by swiping.
  //
  // Like has no translation key — the neighbouring Like button hardcodes its
  // label the same way. Worth fixing across the action row rather than here.
  const swipeLike = useMemo<GestureCardAction>(
    () => ({ id: 'like', label: liked ? 'Unlike' : 'Like', run: handleLikePress }),
    [liked, handleLikePress],
  );
  const swipeSave = useMemo<GestureCardAction>(
    () => ({ id: 'save', label: t('common.save'), run: toggleBookmarkPress }),
    [t, toggleBookmarkPress],
  );
  const pressShare = useMemo<GestureCardAction>(
    () => ({ id: 'share', label: t('common.share'), run: handleNativeShare }),
    [t, handleNativeShare],
  );

  const handleQuoteRepost = useCallback(() => {
    setRepostSheetOpen(false);
    router.push({ pathname: '/create-post', params: { quoted: item.id } });
  }, [router, item.id]);

  const handleReport = () => {
    router.push({ pathname: '/report', params: { targetType: 'echo', targetId: item.id, targetName: item.username } });
  };

  // No entering animation. The feed is a recycling FlashList, and a card reused
  // mid-animation can freeze part-way, as Tools tiles did (2026-11-27). It ran
  // only with Glass Theme on, at 80 ms, so nobody is losing much.
  const entering = undefined;

  const textSize = fontSizes.body;
  const cardMargin = layout.isDesktop ? 20 : layout.isTablet ? 18 : 16;

  const isHero =
    isPhotoPost ||
    (item.postType === 'video' && !!item.videoUri && !item.mediaItems);

  const menuActions: ActionItem[] = [
    ...(item.userId === currentUserId ? [{
      key: 'delete',
      label: ttx('Delete'),
      icon: <Trash color={colors.danger} size={ICON_SIZE.md} />,
      destructive: true,
      onPress: () => {
        void confirmAction({
          title: ttx('Delete post'),
          message: ttx('Are you sure you want to delete this post? This cannot be undone.'),
          confirmLabel: ttx('Delete'),
          destructive: true,
        }).then(async (confirmed) => {
          if (!confirmed) return;
          // Optimistically remove from local state for immediate feedback
                  deleteEcho(item.id);
                  if (remote) {
                    deleteRemoteEchoMut.mutate(item.id);
                  }
        });
      },
    }] : []),
    ...(likeCount > 0 ? [{
      key: 'likes',
      label: ttx('Who liked this'),
      icon: <HeartStraight color={colors.textSecondary} size={ICON_SIZE.md} />,
      onPress: openLikers,
    }] : []),
    {
      key: 'profile',
      label: t('feed.viewProfile'),
      icon: <UserCircle color={colors.textSecondary} size={ICON_SIZE.md} />,
      onPress: () => router.push(`/user/${item.userId}`),
    },
    {
      key: 'less',
      label: t('feed.showLess'),
      icon: <Question color={colors.textSecondary} size={ICON_SIZE.md} />,
      onPress: () => {
        setFeedFeedback({ ...feedFeedback, [item.id]: 'less' });
        tap('success');
        showToast(t('feed.lessLikeThis'), '👍');
      },
    },
    {
      key: 'notinterested',
      label: t('feed.notInterested'),
      icon: <Flag color={colors.textSecondary} size={ICON_SIZE.md} />,
      onPress: () => {
        setNotInterestedIds([...notInterestedIds, item.id]);
        void markNotInterested({ echoId: item.id });
        tap('success');
        showToast(t('feed.hidden'), '✓');
      },
    },
    {
      key: 'notinterestedauthor',
      label: t('feed.notInterestedAuthor', { username: item.username }),
      icon: <Flag color={colors.textSecondary} size={ICON_SIZE.md} />,
      onPress: () => {
        setNotInterestedIds([...notInterestedIds, item.id]);
        void markNotInterested({ authorId: item.userId });
        tap('success');
        showToast(t('feed.hiddenAuthor', { username: item.username }), '✓');
      },
    },
    {
      key: 'mute',
      label: authorMuted ? t('feed.unmute', { username: item.username }) : t('feed.mute', { username: item.username }),
      icon: <UserMinus color={colors.textSecondary} size={ICON_SIZE.md} />,
      onPress: () => {
        const wasMuted = isMuted(item.userId);
        toggleMute(item.userId);
        tap(wasMuted ? 'light' : 'warning');
        showToast(
          wasMuted ? t('feed.unmutedToast', { username: item.username }) : t('feed.mutedToast', { username: item.username }),
          wasMuted ? '🔊' : '🔇',
        );
      },
    },
    {
      key: 'report',
      label: t('feed.report'),
      icon: <Flag color="#F59E0B" size={ICON_SIZE.md} weight="fill" />,
      destructive: true,
      onPress: handleReport,
    },
  ];

  const AllModals = (
    <>
      <ShareSheet visible={shareOpen} onClose={() => setShareOpen(false)} echo={item} />
      <RepostChoiceSheet
        visible={repostSheetOpen}
        onClose={() => setRepostSheetOpen(false)}
        reposted={reposted}
        onRepost={handleRepost}
        onRemix={handleQuoteRepost}
      />
      <ActionSheet visible={menuSheetOpen} onClose={() => setMenuSheetOpen(false)} subtitle={`@${item.username}`} actions={menuActions} />
      {photoOpen && (
        <ZoomableImageViewer
          visible
          uris={item.mediaUris!}
          initialIndex={0}
          canDownload={item.allowDownloads !== false}
          onClose={() => setPhotoOpen(false)}
        />
      )}
    </>
  );

  const ActionsRow = (
    <View ref={actionsRef} collapsable={false} style={{ paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.glassBorder }}>
      <View style={{ marginBottom: 8 }}>
        <ReactionBar
          target={{ kind: 'echo', echoId: item.id }}
          counts={item.reactionCounts}
          userReactions={item.userReactions}
          compact
        />
      </View>
      <GlassRow
        spacing={10}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}
      >
        <ActionButton
          label="Like"
          icon={<HeartStraight color={liked ? '#EF4444' : colors.textMuted} size={ICON_SIZE.md} weight={liked ? 'fill' : 'regular'} />}
          count={likeCount}
          active={liked}
          color="#EF4444"
          onPress={(e) => { e.stopPropagation?.(); handleLikePress(); }}
          // Hold the heart to see who liked the post, on anyone's post.
          onLongPress={(e) => { e.stopPropagation?.(); openLikers(); }}
          accessibilityLabel={liked ? 'Unlike' : 'Like'}
        />
        <ActionButton
          label="Reply"
          icon={<ChatCircle color={colors.textMuted} size={ICON_SIZE.md} />}
          count={item.commentCount || undefined}
          onPress={(e) => { e.stopPropagation?.(); router.push(`/comments/${item.id}`); }}
          accessibilityLabel={`${ttx('Comment')}, ${countLabel(item.commentCount, ttx('comment'), ttx('comments'))}`}
        />
        <ActionButton
          label="Repost"
          icon={<ArrowsClockwise color={reposted ? colors.success : colors.textMuted} size={ICON_SIZE.md} weight={reposted ? 'bold' : 'regular'} />}
          count={displayRepostCount || undefined}
          active={reposted}
          color={colors.success}
          onPress={(e) => { e.stopPropagation?.(); handleRepost(); }}
          onLongPress={(e) => { e.stopPropagation?.(); setRepostSheetOpen(true); }}
          accessibilityLabel={reposted ? 'Undo re-echo' : 'Re-echo'}
        />
        <ActionButton
          label="Save"
          icon={<BookmarkSimple color={bookmarked ? colors.accent : colors.textMuted} size={ICON_SIZE.md} weight={bookmarked ? 'fill' : 'regular'} />}
          active={bookmarked}
          color={colors.accent}
          onPress={(e) => { e.stopPropagation?.(); toggleBookmarkPress(); }}
          accessibilityLabel={bookmarked ? 'Remove bookmark' : 'Bookmark'}
        />
        <ActionButton
          label="Remix"
          // Quote marks: adding a perspective quotes the post. A Git branch read as developer jargon.
          icon={<Quotes color={colors.textMuted} size={ICON_SIZE.md} />}
          onPress={(e) => {
            e.stopPropagation?.();
            router.push({
              pathname: '/remix/[id]',
              params: {
                id: item.id,
                author: item.username,
                ...(item.editorialTitle ? { parentTitle: item.editorialTitle } : {}),
              },
            });
          }}
          accessibilityLabel="Add perspective"
        />
        <ActionButton
          label="Share"
          icon={<ShareNetwork color={colors.textMuted} size={ICON_SIZE.md} />}
          onPress={(e) => { e.stopPropagation?.(); handleNativeShare(); }}
          accessibilityLabel="Share"
        />
      </GlassRow>
    </View>
  );

  if (isHero && !compactFeed) {
    return (
      <Animated.View entering={entering} layout={undefined} style={{ marginHorizontal: layout.isPhone ? 10 : 12, marginVertical: 8 }}>
        <AnimatedPressable
          onPress={handleMainPress}
          depth="soft"
          fadeOnPress
          haptic="light"
          performanceMode="hot"
          style={{ borderRadius: 28, overflow: 'hidden', backgroundColor: colors.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.8)', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, shadowColor: colors.isDark ? '#000' : '#888', shadowOpacity: colors.isDark ? 0.35 : 0.15, shadowRadius: 24, shadowOffset: { width: 0, height: 12 } }}
        >
          <View style={{ height: heroHeight }}>
            {isPhotoPost && (
              <MediaGrid echoId={item.id} uris={item.mediaUris!} items={item.mediaItems} onOpenVideo={openClipInWatch} height={heroHeight} allowDownloads={item.allowDownloads !== false} />
            )}
            {item.postType === 'video' && item.videoUri && !item.mediaItems && (
              <VideoPreview uri={item.videoUri} height={heroHeight} borderRadius={0} echoId={item.id} />
            )}

            {/* Scrims for overlay legibility */}
            <LinearGradient
              colors={['rgba(0,0,0,0.45)', 'transparent']}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 100 }}
              pointerEvents="none"
            />
            <LinearGradient
              colors={['transparent', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.86)']}
              style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 190 }}
              pointerEvents="none"
            />

            {/* Identity overlay */}
            <View style={{ position: 'absolute', top: 14, left: 14, right: 14, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <AnimatedPressable
                onPress={(e) => { e.stopPropagation?.(); router.push(`/user/${item.userId}`); }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 }}
                depth="soft"
                haptic="none"
                performanceMode="hot"
              >
                {/* The whole identity row opens the author's profile. The photo
                    used to open full screen instead; that belongs on the
                    profile itself (ProfileAvatar), not in the feed. */}
                {item.avatarUrl && !avatarError ? (
                  <Image
                    source={{ uri: item.avatarUrl }}
                    style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.85)' }}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    onError={() => setAvatarError(true)}
                  />
                ) : (
                  <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: warmAvatarColor(item.avatarColor, item.username), alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.85)' }}>
                    <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>
                      {(item.displayName || item.username).charAt(0).toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text style={[font.bodySemibold, { fontSize: 14, color: '#fff' }]} numberOfLines={1}>{item.displayName || item.username}</Text>
                    {item.isVerified && <SealCheck color="#fff" size={ICON_SIZE.xs} weight="fill" />}
                    <RankMark userId={item.userId} />
                  </View>
                  <Text style={{ color: item.isPending ? '#60A5FA' : 'rgba(255,255,255,0.72)', fontSize: 11, fontWeight: item.isPending ? '600' : '500', letterSpacing: -0.2 }}>{item.isPending ? 'Pending' : getTimeAgo(item.createdAt)}</Text>
                </View>
              </AnimatedPressable>
              {showFollowCta && (
                <AnimatedPressable
                  onPress={(e) => { e.stopPropagation?.(); toggleFollowUser(item.userId); }}
                  disabled={followPendingId === item.userId}
                  accessibilityRole="button"
                  accessibilityLabel={`Follow ${item.username}`}
                  depth="soft" haptic="light" performanceMode="hot"
                  style={{ height: 30, paddingHorizontal: 12, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.5)', opacity: followPendingId === item.userId ? 0.6 : 1 }}
                >
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{t('feed.follow')}</Text>
                </AnimatedPressable>
              )}
              <SpeakButton text={readableText} id={`echo:${item.id}`} color="rgba(255,255,255,0.92)" size={20} />
              <AnimatedPressable
                onPress={(e) => { e.stopPropagation?.(); setMenuSheetOpen(true); }}
                depth="medium" fadeOnPress haptic="light" performanceMode="hot"
                accessibilityLabel="More options" accessibilityRole="button"
              >
                <DotsThree color="#fff" size={22} weight="bold" />
              </AnimatedPressable>
            </View>

            {/* Title overlay — just the hook, so the image stays clean. The
                author note + hashtags moved below the media (see strip). */}
            {!!(item.editorialTitle ?? item.prompt) && (
              <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, padding: 16 }}>
                <Text style={[font.display, { fontSize: 22, color: '#fff', lineHeight: 29, letterSpacing: -0.5, textShadowColor: 'rgba(0,0,0,0.3)', textShadowOffset: {width: 0, height: 2}, textShadowRadius: 4 }]} numberOfLines={2}>
                  {captionOf(item.editorialTitle ?? item.prompt)}
                </Text>
              </View>
            )}
          </View>
        </AnimatedPressable>
        {(!!item.musicTitle || !!item.authorNote || (item.hashtags && item.hashtags.length > 0)) && (
          <View style={{ paddingHorizontal: 14, paddingTop: 10, gap: 6 }}>
            {/* The song sits under the photo, not on it: Spotify's rules forbid
                overlaying its cover art, and the image stays clean. */}
            {!!item.musicTitle && (
              <MusicSticker title={item.musicTitle} artist={item.musicArtist} url={item.musicUrl} coverUrl={item.musicCoverUrl} />
            )}
            {!!item.authorNote && (
              <Text style={{ fontSize: 13.5, color: colors.textSecondary, lineHeight: 19 }} numberOfLines={2}>
                {item.authorNote}
              </Text>
            )}
            {item.hashtags && item.hashtags.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {item.hashtags.slice(0, 3).map(tag => (
                  <Pressable key={tag} onPress={(e) => { e.stopPropagation?.(); openRoute({ pathname: '/(tabs)/explore', params: { q: `#${tag}` } }); }}>
                    <Text style={{ color: colors.accent, fontSize: 12.5, fontWeight: '600' }}>#{tag}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        )}
        <View style={{ paddingHorizontal: 4, paddingTop: 9 }}>
          {ActionsRow}
        </View>
        {AllModals}
      </Animated.View>
    );
  }

  const canvasTint = item.avatarColor || colors.accent;
  return (
    <Animated.View
      entering={entering}
      layout={undefined}
      style={compactFeed ? undefined : { marginHorizontal: layout.isPhone ? 10 : 12, marginVertical: 8 }}
    >
      <View style={compactFeed ? {
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
        // Off phone the divider is inset to the content edge. Full-bleed it ran
        // past the photo and action row by the card padding on each side.
        marginHorizontal: layout.isPhone ? 0 : cardMargin,
      } : {
        borderRadius: 28,
        overflow: 'hidden',
        backgroundColor: colors.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.8)',
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.glassBorder,
        shadowColor: colors.isDark ? '#000' : '#888',
        shadowOpacity: colors.isDark ? 0.35 : 0.15,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 12 },
      }}>
      {!compactFeed && (
        <LinearGradient
          colors={[`${canvasTint}3D`, `${canvasTint}12`, 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      )}
      <GestureCard
        swipeEnabled={!hasPhotoCarousel}
        swipeRight={swipeLike}
        swipeLeft={swipeSave}
        longPress={pressShare}
        longPressExcludeRef={actionsRef}
        revealRight={
          <HeartStraight color="#EF4444" size={26} weight={liked ? 'regular' : 'fill'} />
        }
        revealLeft={
          <BookmarkSimple color={colors.accent} size={26} weight={bookmarked ? 'regular' : 'fill'} />
        }
      >
      <AnimatedPressable
        onPress={handleMainPress}
        depth="soft"
        fadeOnPress
        haptic="light"
        performanceMode="hot"
        style={{
          paddingHorizontal: compactFeed ? (layout.isPhone ? cardMargin : 0) : 18,
          paddingVertical: compactFeed ? 14 : 17,
        }}
      >
        {item.repostedByUsername && (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, marginLeft: 4, gap: 6 }}>
            <ArrowsClockwise color={colors.textMuted} size={ICON_SIZE.xs} />
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{item.repostedByUsername} re-echoed</Text>
          </View>
        )}
        {item.parentEchoId && (() => {
          const chip = item.perspectiveType ? PERSPECTIVE_CHIP[item.perspectiveType] : null;
          const chipColor = chip?.color ?? colors.textMuted;
          const verb = chip?.verb ?? 'Perspective';
          return (
            <Pressable
              onPress={(e) => { e.stopPropagation?.(); router.push({ pathname: '/thread/[id]', params: { id: String(item.parentEchoId) } }); }}
              style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 8 }}
            >
              <View style={{ width: 2.5, height: 14, borderRadius: 2, backgroundColor: chipColor }} />
              <Text style={{ color: chipColor, fontSize: fontSizes.caption, ...font.bodyMedium }}>
                {verb}{item.parentAuthorUsername ? ` @${item.parentAuthorUsername}` : ''}
              </Text>
            </Pressable>
          );
        })()}
        {!item.parentEchoId && (item.remixCount ?? 0) >= 3 && (
          <Pressable
            onPress={(e) => { e.stopPropagation?.(); router.push({ pathname: '/evolution/[rootId]', params: { rootId: item.remixRootId ?? item.id } }); }}
            style={{ marginBottom: 10 }}
          >
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, ...font.body }}>
              {item.remixCount} perspectives →
            </Text>
          </Pressable>
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: compactFeed ? 8 : 12, gap: 0 }}>
          {showAvatars && (
            <AnimatedPressable
              onPress={(e) => { e.stopPropagation?.(); router.push(`/user/${item.userId}`); }}
              accessibilityRole="button"
              accessibilityLabel={item.displayName || item.username}
              depth="medium"
              fadeOnPress
              haptic="light"
              performanceMode="hot"
            >
              {item.avatarUrl ? (
                <Image
                  source={{ uri: item.avatarUrl }}
                  style={{ width: compactFeed ? 30 : 40, height: compactFeed ? 30 : 40, borderRadius: compactFeed ? 15 : 20, marginRight: 12, borderWidth: 1.5, borderColor: `${canvasTint}66` }}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
              ) : (
                <View
                  // Same size as the photo above (was 28/36 against the photo's 30/40).
                  style={{ width: compactFeed ? 30 : 40, height: compactFeed ? 30 : 40, borderRadius: compactFeed ? 15 : 20, alignItems: 'center', justifyContent: 'center', marginRight: 12, backgroundColor: warmAvatarColor(item.avatarColor, item.username), borderWidth: 1.5, borderColor: `${canvasTint}66` }}
                >
                  <Text style={{ color: '#fff', fontWeight: '700', fontSize: fontSizes.small }}>
                    {(item.displayName || item.username).charAt(0).toUpperCase()}
                  </Text>
                </View>
              )}
            </AnimatedPressable>
          )}
          <AnimatedPressable
            onPress={(e) => { e.stopPropagation?.(); router.push(`/user/${item.userId}`); }}
            depth="soft"
            haptic="none"
            performanceMode="hot"
            style={[{ flex: 1 }, { minWidth: 0 }]}
          >
            <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 4 }, { minWidth: 0 }]}>
              <Text style={[font.bodySemibold, { fontSize: textSize, color: colors.text, letterSpacing: -0.3, flexShrink: 1 }]} numberOfLines={1}>{item.displayName || item.username}</Text>
              {item.isVerified && <SealCheck color={colors.accent} size={ICON_SIZE.xs} weight="fill" />}
              <RankMark userId={item.userId} size={14} />
            </View>
            {!compactFeed && <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>@{item.username}</Text>}
          </AnimatedPressable>
          {/* Time is lightweight metadata, not a chip — keeps the header calm. */}
          <Text style={{ color: item.isPending ? colors.accent : colors.textSecondary, fontSize: fontSizes.caption, marginLeft: 8, marginRight: 8, fontWeight: item.isPending ? '600' : '500', letterSpacing: -0.2 }}>
            {item.isPending ? 'Pending' : getTimeAgo(item.createdAt)}
          </Text>
          {pinned && <PushPin color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" style={{ marginRight: 6 }} />}
          {showFollowCta && (
            <AnimatedPressable
              onPress={(e) => { e.stopPropagation?.(); toggleFollowUser(item.userId); }}
              disabled={followPendingId === item.userId}
              accessibilityRole="button"
              accessibilityLabel={`Follow ${item.username}`}
              haptic="light" performanceMode="hot"
              // Sized to the 34px icon buttons beside it and flat rather than raised:
              // as a filled accent pill with a shadow it stood taller than everything
              // else in the row and read as a floating blob.
              style={{ height: 30, paddingHorizontal: 12, borderRadius: 15, marginRight: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentMuted, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.accent, opacity: followPendingId === item.userId ? 0.6 : 1 }}
            >
                <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700', letterSpacing: -0.1 }}>{t('feed.follow')}</Text>
            </AnimatedPressable>
          )}
          {/* The speaker had no margin of its own: on device it sat flush against the 34px
              menu button, and against the Follow pill despite the pill's marginRight. */}
          <View style={{ marginHorizontal: 8 }}>
            <SpeakButton text={readableText} id={`echo:${item.id}`} size={20} />
          </View>
          <AnimatedPressable
            onPress={(e) => { e.stopPropagation?.(); setMenuSheetOpen(true); }}
            depth="medium"
            fadeOnPress
            haptic="light"
            performanceMode="hot"
            // Unlabelled before (TalkBack read "button"), and the depth path adds no default
            // hitSlop, so the 34pt circle was the whole target: 7pt each side makes it 48.
            accessibilityLabel={ttx('More options')}
            accessibilityRole="button"
            hitSlop={7}
            style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceHover }}
          >
            <DotsThree color={colors.textMuted} size={22} weight="bold" />
          </AnimatedPressable>
        </View>

        {!!item.musicTitle && (
          <View style={{ marginBottom: 10 }}>
            <MusicSticker title={item.musicTitle} artist={item.musicArtist} url={item.musicUrl} coverUrl={item.musicCoverUrl} />
          </View>
        )}

        {item.postType === 'musing' && !!item.prompt && (
          <Text
            style={[
              font.quote,
              { color: colors.text, fontSize: compactFeed ? 16 : 19, lineHeight: compactFeed ? 24 : 28, marginBottom: compactFeed ? 8 : 12 },
            ]}
            numberOfLines={compactFeed ? 4 : 10}
          >
            {captionOf(item.prompt)}
          </Text>
        )}

        {(!item.postType || item.postType === 'text') && (
          <>
            {!!item.prompt && !item.coAuthor && (
              <Text
                style={[
                  font.display,
                  { color: colors.text, fontSize: compactFeed ? 17 : 23, lineHeight: compactFeed ? 23 : 30, marginBottom: compactFeed ? 6 : 10 },
                ]}
                numberOfLines={compactFeed ? 2 : 4}
              >
                {captionOf(item.editorialTitle ?? item.prompt)}
              </Text>
            )}
            {!!(item.authorNote ?? (showPreviewCards ? item.response : null)) && !item.coAuthor && (
              <LinkifiedText
                text={item.authorNote ?? item.response}
                style={[
                  font.body,
                  { fontSize: textSize, color: colors.textSecondary, lineHeight: Math.round(textSize * 1.55), marginBottom: compactFeed ? 8 : 12, letterSpacing: 0 },
                ]}
                numberOfLines={compactFeed ? 3 : 4}
              />
            )}
            {item.coAuthor && item.response && item.coAuthorResponse && (
              <View style={{ flexDirection: compactFeed ? 'column' : 'row', gap: 8, marginBottom: 12 }}>
                <View style={{ flex: 1, padding: 10, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                    <Avatar name={item.displayName} color={item.avatarColor} url={item.avatarUrl} size={18} />
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600' }} numberOfLines={1}>@{item.username}</Text>
                  </View>
                  <LinkifiedText
                    text={item.response}
                    style={{ fontSize: textSize - 1, color: colors.textSecondary, lineHeight: Math.round((textSize - 1) * 1.5) }}
                    numberOfLines={compactFeed ? 3 : 5}
                  />
                </View>
                <View style={{ flex: 1, padding: 10, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                    <Avatar name={item.coAuthor.displayName} color={item.coAuthor.avatarColor} url={item.coAuthor.avatarUrl} size={18} />
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600' }} numberOfLines={1}>@{item.coAuthor.username}</Text>
                  </View>
                  <LinkifiedText
                    text={item.coAuthorResponse}
                    style={{ fontSize: textSize - 1, color: colors.textSecondary, lineHeight: Math.round((textSize - 1) * 1.5) }}
                    numberOfLines={compactFeed ? 3 : 5}
                  />
                </View>
              </View>
            )}
            {item.quotedEcho && (() => { try { return <QuotedEchoCard echo={item.quotedEcho!} compact={compactFeed} />; } catch { return null; } })()}
          </>
        )}

        {(item.postType === 'photo' || !!item.mediaItems) && (
          <View style={{ marginBottom: 12 }}>
            {!!item.prompt && (
              <Text style={{ fontSize: textSize, color: colors.text, marginBottom: 10 }} numberOfLines={compactFeed ? 1 : 3}>{captionOf(item.prompt)}</Text>
            )}
            {item.mediaUris && item.mediaUris.length > 0 && (
              <MediaGrid echoId={item.id} uris={item.mediaUris} items={item.mediaItems} onOpenVideo={openClipInWatch} allowDownloads={item.allowDownloads !== false} />
            )}
          </View>
        )}

        {item.postType === 'video' && item.videoUri && !item.mediaItems && (
          <View style={{ marginBottom: 12 }}>
            {!!item.prompt && (
              <Text style={{ fontSize: textSize, color: colors.text, marginBottom: 10 }} numberOfLines={compactFeed ? 1 : 3}>{captionOf(item.prompt)}</Text>
            )}
            <VideoTile
              uri={item.videoUri}
              borderRadius={radius.md}
              viewCount={item.viewCount}
              onPress={() => openRoute({ pathname: '/(tabs)/watch', params: { echoId: item.id } } as Href)}
            />
          </View>
        )}

        {item.postType === 'poll' && item.poll && (
          <View style={{ marginBottom: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 }}>
              <ChartBar color={colors.textMuted} size={ICON_SIZE.xs} weight="bold" />
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '500' }}>
                {ttx('Poll')}
              </Text>
            </View>
            {!!item.prompt && (
              <Text style={{ fontSize: textSize, color: colors.text, fontWeight: '600', marginBottom: 12 }} numberOfLines={compactFeed ? 1 : undefined}>{captionOf(item.prompt)}</Text>
            )}
            {!compactFeed && (
              <PollView poll={item.poll} echoId={item.id} votePoll={votePoll} colors={colors} radius={radius} fontSizes={fontSizes} />
            )}
            {compactFeed && (
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{item.poll.options.length} options · {item.poll.totalVotes} votes</Text>
            )}
          </View>
        )}

        {!compactFeed && item.hashtags && item.hashtags.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {item.hashtags.slice(0, 3).map(tag => (
              <Pressable
                key={tag}
                onPress={(e) => { e.stopPropagation?.(); openRoute({ pathname: '/(tabs)/explore', params: { q: `#${tag}` } }); }}
                style={{ borderRadius: 999, backgroundColor: `${colors.accent}16`, paddingHorizontal: 9, paddingVertical: 5 }}
              >
                <Text style={{ color: colors.accent, fontSize: fontSizes.caption, ...font.bodySemibold }}>#{tag}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {!compactFeed && (item.viewCount ?? 0) > 0 && (
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginBottom: 8, ...font.bodyMedium }}>{item.viewCount?.toLocaleString()} views</Text>
        )}

        {ActionsRow}
      </AnimatedPressable>
      </GestureCard>
      </View>
      {AllModals}
    </Animated.View>
  );
});
