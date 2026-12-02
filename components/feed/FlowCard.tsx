import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ttx } from '../../lib/i18n/i18n';
import { ICON_SIZE } from '../../lib/ui/icons';

import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { HeartStraight, ChatCircle, ShareNetwork, BookmarkSimple, DownloadSimple, SpeakerHigh, SpeakerSlash, Play, Pause, Eye, Plus } from 'phosphor-react-native';
import { FeedItem } from '../../types/index';
import { VideoPreview } from './VideoPreview';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { flowCardFrame } from '../../lib/ui/flowCardFrame';
import { useTheme } from '../../lib/ui/theme';
import { warmAvatarColor } from '../../lib/social/avatarPalette';
import { useToggleRemoteLike, useToggleRemoteBookmark } from '../../hooks/useSupabaseSocial';
import { useDwellView } from '../../hooks/useDwellView';
import { recordRemoteEchoView } from '../../lib/supabaseEchoApi';
import { CommentsSheet } from './CommentsSheet';
import { useAppStore } from '../../store/useAppStore';
import { saveMediaToDevice } from '../../lib/media/mediaDownload';
import { showToast } from '../ui/Toast';
import { useActiveVideoStore } from '../../store/useActiveVideoStore';
import Animated, { useSharedValue, useAnimatedStyle, withSpring, withSequence, withTiming, runOnJS, withDelay } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import { personName } from '../../lib/social/personName';
import { echoUrl } from '../../lib/routing/echoUrl';
import { useFollow } from '../../hooks/queries/useFollow';
import { formatViewCount } from '../../lib/media/viewCount';
import { captionLines } from '../../lib/feed/reverbCaption';

const TEXT_SHADOW = {
  textShadowColor: 'rgba(0, 0, 0, 0.4)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 4,
};

const ICON_SHADOW = {
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.3,
  shadowRadius: 4,
  elevation: 5,
};

function formatCount(n: number): string {
  if (!n) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

// One column of actions, every button the same 48 pt target and the same glyph size, so the rail reads as
// one object. A count sits under the glyph where there is one worth showing; the rest are icon-only and
// carry their name for screen readers.
const RAIL_BUTTON = 48;

function ActionButton({ icon: Icon, color = '#fff', label, count, onPress, onLongPress, dimmed = false }: {
  icon: any; color?: string; label: string; count?: string; onPress: () => void; onLongPress?: () => void; dimmed?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count}` : label}
      style={{ width: RAIL_BUTTON, alignItems: 'center', opacity: dimmed ? 0.5 : 1 }}
    >
      <View style={[{ height: 32, alignItems: 'center', justifyContent: 'center' }, ICON_SHADOW]}>
        <Icon size={30} color={color} weight="fill" />
      </View>
      {count !== undefined && (
        <Text style={{ color: '#fff', fontSize: 12, marginTop: 2, fontWeight: '600', fontVariant: ['tabular-nums'], ...TEXT_SHADOW }}>
          {count}
        </Text>
      )}
    </Pressable>
  );
}

export function FlowCard({ item, index, height: heightProp, clearTabBar = false }: {
  item: FeedItem;
  index: number;
  height?: number;
  /**
   * True on the video tab, where the floating tab pill sits over the bottom of the card: the video's
   * box then ends above the pill so none of the picture is hidden behind it. False for the full-screen
   * view of a post, which has no pill and keeps the video full bleed.
   */
  clearTabBar?: boolean;
}) {
  const { colors, font } = useTheme();
  const layout = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  
  // The list's own measured height when it gives one: a page that is not exactly as tall as the list's
  // viewport makes the snapping land between pages, and the list nudges back (the bounce on Android).
  const height = heightProp ?? layout.height;
  const frame = flowCardFrame({
    height,
    clearTabBar,
    barClearance: layout.bottomBarClearance,
    insetBottom: insets?.bottom || 0,
    isDesktop: layout.isDesktop,
  });
  const { isFollowing, isRequested, toggle: toggleFollow } = useFollow();
  const currentUserId = useAppStore(s => s.userId);
  const canFollow = !!item.userId && item.userId !== currentUserId && !isFollowing(item.userId) && !isRequested(item.userId);
  const [captionOpen, setCaptionOpen] = useState(false);
  const { mutate: toggleLike } = useToggleRemoteLike();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const { mutate: toggleBookmark } = useToggleRemoteBookmark();
  
  // Paused is per card and deliberately not global: scrolling to the next
  // video should start it playing, not inherit a pause from the last one.
  const [paused, setPaused] = useState(false);
  const activeEchoId = useActiveVideoStore(s => s.activeEchoId);

  // A video counts as viewed once it has been the one on screen for a couple of
  // seconds. Only a like or a tap used to write a view, so a clip watched to the
  // end counted as zero and likes outran views.
  useDwellView(item.id, activeEchoId === item.id, recordRemoteEchoView);

  // Clear the pause once this card is no longer the one on screen. Without
  // this, scrolling away from a paused video and back leaves it stuck paused
  // with no indication why.
  useEffect(() => {
    if (activeEchoId !== item.id && paused) setPaused(false);
  }, [activeEchoId, item.id, paused]);
  const soundEnabled = useAppStore(s => s.soundEnabled);
  const setSoundEnabled = useAppStore(s => s.setSoundEnabled);

  const avatarColor = warmAvatarColor(item.displayName || 'E');

  // Double tap heart animation state
  const heartScale = useSharedValue(0);
  const heartOpacity = useSharedValue(0);
  const [heartPos, setHeartPos] = useState({ x: 0, y: 0 });

  // Mute indicator animation state
  const muteScale = useSharedValue(0);
  const muteOpacity = useSharedValue(0);

  const onDoubleTap = useCallback((x: number, y: number) => {
    setHeartPos({ x, y });
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    
    heartScale.value = 0;
    heartOpacity.value = 1;
    heartScale.value = withSequence(
      withSpring(1.2, { damping: 12, stiffness: 200 }),
      withSpring(1.0, { damping: 10, stiffness: 150 }),
      withDelay(400, withTiming(0, { duration: 300 }))
    );
    heartOpacity.value = withSequence(
      withTiming(1, { duration: 50 }),
      withDelay(600, withTiming(0, { duration: 300 }))
    );

    if (!item.isLiked) {
      toggleLike({ echoId: item.id, like: true });
    }
  }, [item.isLiked, item.id, toggleLike, heartScale, heartOpacity]);

  // Tap pauses. This used to toggle sound, which is why tapping to pause
  // appeared to do nothing — the video muted and kept playing. Sound moved to
  // its own button so it is still reachable.
  const onSingleTap = useCallback(() => {
    setPaused(p => !p);

    muteScale.value = 0.5;
    muteOpacity.value = 1;
    muteScale.value = withSpring(1, { damping: 15 });
    muteOpacity.value = withSequence(
      withTiming(1, { duration: 100 }),
      withDelay(800, withTiming(0, { duration: 300 }))
    );
  }, [muteScale, muteOpacity]);

  const toggleSound = useCallback(() => {
    setSoundEnabled(!soundEnabled);
  }, [soundEnabled, setSoundEnabled]);

  const [saving, setSaving] = useState(false);
  const handleSaveToDevice = useCallback(async () => {
    if (saving) return;
    // Re-checked here even though the button is hidden when the author has
    // opted out: the gate is the author's decision, and it should not depend on
    // a render path staying correct.
    if (item.allowDownloads === false) {
      showToast('This creator does not allow downloads.');
      return;
    }
    setSaving(true);
    const result = await saveMediaToDevice(item.videoUri);
    setSaving(false);
    if (!result.ok) showToast(result.reason);
  }, [saving, item.allowDownloads, item.videoUri]);

  const singleTap = Gesture.Tap().maxDuration(250).onStart(() => { runOnJS(onSingleTap)(); });
  const doubleTap = Gesture.Tap().numberOfTaps(2).maxDelay(250).onStart((e) => { runOnJS(onDoubleTap)(e.x, e.y); });
  const taps = Gesture.Exclusive(doubleTap, singleTap);

  const heartStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: -60 },
      { translateY: -60 },
      { scale: heartScale.value },
      { rotate: '-10deg' }
    ],
    opacity: heartOpacity.value,
  }));

  const muteStyle = useAnimatedStyle(() => ({
    transform: [{ scale: muteScale.value }],
    opacity: muteOpacity.value,
  }));
  
  if (item.postType !== 'video' || !item.videoUri) {
    return (
      <View style={{ height, width: '100%', backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.textMuted }}>{ttx('Unsupported media type')}</Text>
      </View>
    );
  }

  return (
    <View style={{ height, width: '100%', backgroundColor: '#000' }}>
      {/* The video's box: the whole card, or on the video tab the part above the tab pill (the player
          covers its box, so a box that ran under the pill hid the bottom of every video). */}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: frame.videoHeight }}>
        <VideoPreview
          uri={item.videoUri}
          height={frame.videoHeight}
          borderRadius={0}
          echoId={item.id}
          paused={paused}
          // Safe here and only here: the Flow pages one full-screen card at a
          // time, so a card without a player is never on screen. The list keeps
          // ~3 cards mounted, which meant 3 hardware decoders alive to show
          // one video.
          releaseWhenInactive
        />
      </View>

      {/* The tap surface sits ON TOP of the video, not around it.
          expo-video's VideoView is a native surface; when it was a descendant
          of the GestureDetector it consumed the touch itself and neither the
          single nor the double tap ever fired. A transparent sibling above it
          receives the touch instead.
          Controls rendered after this are still tappable — later siblings take
          the touch first. */}
      <GestureDetector gesture={taps}>
        <View style={StyleSheet.absoluteFill} collapsable={false} />
      </GestureDetector>

      <Animated.View pointerEvents="none" style={[{
        position: 'absolute', left: heartPos.x, top: heartPos.y, width: 120, height: 120,
        alignItems: 'center', justifyContent: 'center', ...ICON_SHADOW,
      }, heartStyle]}>
        <LinearGradient
          colors={['#FF2A54', '#FF4B72']}
          style={{ width: 100, height: 100, borderRadius: 50, position: 'absolute', opacity: 0.8, filter: 'blur(10px)' }}
        />
        <HeartStraight weight="fill" color="#FF2A54" size={130} />
      </Animated.View>

      {/* Sound has its own control now that tapping the video pauses it.
          Sits above the gesture layer so it is not swallowed by the tap. */}
      <Pressable
        onPress={toggleSound}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={soundEnabled ? 'Mute video' : 'Unmute video'}
        style={{
          position: 'absolute',
          top: (insets?.top || 0) + 12,
          right: 16,
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'rgba(0,0,0,0.45)',
        }}
      >
        {soundEnabled ? (
          <SpeakerHigh color="#fff" size={ICON_SIZE.md} weight="fill" />
        ) : (
          <SpeakerSlash color="#fff" size={ICON_SIZE.md} weight="fill" />
        )}
      </Pressable>

      <Animated.View pointerEvents="none" style={[{
        position: 'absolute', top: '45%', alignSelf: 'center',
        backgroundColor: 'rgba(0,0,0,0.4)', padding: 24, borderRadius: 40,
        alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)'
      }, muteStyle]}>
        {paused ? (
          <Play color="#fff" size={42} weight="fill" />
        ) : (
          <Pause color="#fff" size={42} weight="fill" />
        )}
      </Animated.View>

      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.28)', 'rgba(0,0,0,0.72)']}
        locations={[0, 0.45, 1]}
        style={{
          // The bottom edge of the video's box (see lib/ui/flowCardFrame): above the tab pill on the
          // video tab, the card's own bottom otherwise. Not the scroll-list padding every other
          // screen uses: that reserves 110pt plus the inset and left a ~56pt empty band.
          position: 'absolute', bottom: frame.overlayBottom, left: 0, right: 0,
          paddingTop: 96, paddingBottom: frame.overlayPaddingBottom,
          paddingHorizontal: 16, flexDirection: 'row', alignItems: 'flex-end',
          justifyContent: 'space-between', pointerEvents: 'box-none'
        }}
      >
        <View style={{ flex: 1, paddingRight: 20 }}>
          <Pressable onPress={() => router.push(`/user/${item.userId}`)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${personName(item)}, profile`}>
            <Text numberOfLines={1} style={[font.bodyBold, { color: '#fff', fontSize: 16, letterSpacing: 0.1, ...TEXT_SHADOW }]}>{personName(item)}</Text>
          </Pressable>

          {captionLines(item.prompt).length > 0 && (
            <Pressable onPress={() => setCaptionOpen(o => !o)} accessibilityRole="button" accessibilityLabel={captionOpen ? 'Show less' : 'Show more'} style={{ marginTop: 6 }}>
              <Text
                style={[font.bodyMedium, { color: 'rgba(255,255,255,0.96)', fontSize: 14.5, lineHeight: 20, ...TEXT_SHADOW }]}
                numberOfLines={captionOpen ? 12 : 2}
              >
                {captionLines(item.prompt).join('\n')}
              </Text>
            </Pressable>
          )}

          {item.viewCount !== undefined && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8, opacity: 0.8 }}>
              <Eye size={ICON_SIZE.xs} color="#fff" weight="fill" />
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '600', ...TEXT_SHADOW }}>{formatViewCount(item.viewCount)}</Text>
            </View>
          )}
        </View>

        <View style={{ alignItems: 'center', gap: 16 }}>
          <View style={{ alignItems: 'center', marginBottom: canFollow ? 8 : 0 }}>
            <Pressable
              onPress={() => router.push(`/user/${item.userId}`)}
              accessibilityRole="button"
              accessibilityLabel={`${personName(item)}, profile`}
              style={{
                width: 48, height: 48, borderRadius: 24,
                backgroundColor: avatarColor, overflow: 'hidden',
                borderWidth: 2, borderColor: '#fff',
                ...ICON_SHADOW
              }}
            >
              {item.avatarUrl ? (
                <Image source={item.avatarUrl} style={{ width: '100%', height: '100%' }} />
              ) : (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: '#fff', fontSize: 18, fontWeight: 'bold' }}>
                    {item.displayName?.[0]?.toUpperCase() || 'E'}
                  </Text>
                </View>
              )}
            </Pressable>
            {/* Follow, for real: it was a "+" that did nothing. Gone once you follow, or ask to. */}
            {canFollow && (
              <Pressable
                onPress={() => toggleFollow(item.userId)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Follow ${personName(item)}`}
                style={{ position: 'absolute', bottom: -9, backgroundColor: colors.accent, borderRadius: 11, width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#000' }}
              >
                <Plus size={13} color="#000" weight="bold" />
              </Pressable>
            )}
          </View>

          <ActionButton
            icon={HeartStraight}
            color={item.isLiked ? '#FF2A54' : '#fff'}
            label={item.isLiked ? 'Unlike' : 'Like'}
            count={formatCount(item.likes) || '0'}
            onPress={() => toggleLike({ echoId: item.id, like: !item.isLiked })}
            // Hold the heart to see who liked it.
            onLongPress={() => router.push(`/likes/${item.id}` as never)}
          />
          <ActionButton
            icon={ChatCircle}
            label="Comments"
            count={formatCount(item.commentCount) || '0'}
            onPress={() => setCommentsOpen(true)}
          />
          <ActionButton
            icon={BookmarkSimple}
            color={item.isBookmarked ? '#FBBF24' : '#fff'}
            label={item.isBookmarked ? 'Remove from saved' : 'Save'}
            onPress={() => toggleBookmark({ echoId: item.id, bookmark: !item.isBookmarked })}
          />
          {item.allowDownloads !== false && (
            <ActionButton
              icon={DownloadSimple}
              label={saving ? 'Saving' : 'Download'}
              dimmed={saving}
              onPress={handleSaveToDevice}
            />
          )}
          <ActionButton
            icon={ShareNetwork}
            label="Share"
            onPress={() => {
              import('react-native').then(({ Share }) => {
                const url = echoUrl(item.id);
                Share.share({ url, message: `Check out this post by @${item.username}: ${url}` });
              });
            }}
          />
        </View>
      </LinearGradient>

      <CommentsSheet
        visible={commentsOpen}
        echoId={item.id}
        onClose={() => setCommentsOpen(false)}
      />
    </View>
  );
}
