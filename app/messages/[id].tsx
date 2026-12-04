import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { useVoiceScreenActions } from '../../lib/voice/useVoiceScreenActions';
import {
  View, Text, Platform, ScrollView,
  TextInput as RNTextInput, Pressable, StyleSheet, Modal,
  ActivityIndicator, Alert, Dimensions, AppState, Keyboard,
} from 'react-native';
import { KeyboardAvoidingView } from '../../components/ui/KeyboardAvoidingView';
import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { clearActiveConversation, setActiveConversation } from '../../lib/notifications/activeChat';
import { clearConversationNotifications } from '../../lib/notifications/tray';
import { prefetchSendTargets } from '../../lib/e2ee/messages';
import { safeBack } from '../../lib/routing/safeBack';
import { clientIdOfFailedDM } from '../../lib/social/dmLocalIds';
import { speak, isTtsAvailable } from '../../lib/mini-apps/tts';
import {
  PaperPlaneTilt, Quotes, SealCheck, Flag,
  Waveform, Copy, Trash, ArrowBendUpLeft, PencilSimple, SpeakerHigh,
  PushPin, X, ArrowFatLinesUp,
  Camera, Plus, LinkSimple, UserCircle, Images, MagnifyingGlass,
  Microphone, Play, Pause, ShareFat, WarningCircle, Users, Heart, Translate, BookmarkSimple, PaintBrush, Checks, CheckCircle, Check,
  ChatCircleText, Smiley, Hourglass, Calendar, Flame, LockSimple,
} from 'phosphor-react-native';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import {
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type AudioPlayer,
} from 'expo-audio';
import Animated, {
  FadeIn, FadeInUp, FadeOut, SlideInDown, SlideOutDown, ZoomIn, LinearTransition,
  runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming,
  withRepeat, withSequence, withDelay,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { FeedCardSkeleton } from '../../components/ui/Skeleton';
import { showToast } from '../../components/ui/Toast';
import { isRecipientNotReady } from '../../lib/e2ee/crypto';
import { RECIPIENT_NOT_READY_MESSAGE } from '../../lib/core/mutationErrors';
import { streamEchoAI } from '../../lib/ai/api';
import { EMOJI_CATEGORIES, searchEmoji } from '../../lib/media/emojiData';
import { persistGet, persistSet } from '../../store/persist';
import { recordAppOpen } from '../../lib/ai/personalNudges';
import { Avatar } from '../../components/ui/Avatar';
import { useAppStore } from '../../store/useAppStore';
import { useTheme, usePresenceUpdates } from '../../lib/ui/theme';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { HlsVideoPlayer } from '../../components/media/HlsVideoPlayer';
import {
  useRemoteMessages,
  useSendRemoteDM,
  useSendImageDM,
  useSendVoiceDM,
  useSendLinkDM,
  useSendContactDM,
  useSendEchoDM,
  useEditMessage,
  usePinMessage,
  useRemoteConversation,
  useMarkRead,
  useMyReadMarker,
  useDeleteMessage,
  useToggleReaction,
  useTypingIndicator,
  useDiscardLocalMessage,
  useClaimDMClientId,
  useForwardMessage,
  useRemoteConversations,
} from '../../hooks/queries/useDMs';
import { markMessagesRead, dismissConversationNotifications, fetchGroupMembers, fetchConversationPrefs, setDMPref, type GroupMember, type RemoteMessageReaction, type ConversationPrefs } from '../../lib/supabaseEchoApi';
import { supabase } from '../../lib/supabase';
import { usePresence } from '../../lib/social/presence';
import { presencePhrase, usePresenceStore } from '../../lib/social/presenceCore';
import { isReadForViewer } from '../../lib/social/readState';
import type { Conversation, DirectMessage } from '../../types';
import { userUrl } from '../../lib/routing/echoUrl';
import { openExternalUrl } from '../../lib/routing/openExternalUrl';
import { ttx } from '../../lib/i18n/i18n';
import { playbackEnded } from '../../lib/mini-apps/audioPlayback';
import { BackButton } from '../../components/ui/BackButton';
import { WARM, BRAND, ON_MEDIA, SHADOW } from '../../lib/ui/fixedColors';
import { ownBubbleTones } from '../../lib/ui/ownBubble';
import { confirmAction } from '../../lib/ui/confirm';
import { shouldFollowKeyboard } from '../../lib/ui/keyboardFollow';

/**
 * A failed 1:1 send. "Try again" is wrong when the recipient has no device to
 * seal to (E2EE fails closed), so that case says what is actually needed.
 */
function alertSendFailed(error: unknown, fallback: string) {
  if (isRecipientNotReady(error)) {
    Alert.alert(ttx('Can’t send yet'), ttx(RECIPIENT_NOT_READY_MESSAGE));
    return;
  }
  Alert.alert('Error', fallback);
}

// ─── Constants ───────────────────────────────────────────────────────────────

const QUICK_REACTIONS = ['❤️', '👍', '😂', '💪', '💡', '🔥'];

const QUICK_STARTERS: Record<string, string> = {
  followup: 'Curious what part of this stood out to you most?',
  summary:  'My short take: this post felt especially useful because ',
  draft:    'This could probably turn into a follow-up post about ',
};

interface SavedMessage {
  id: string;
  content: string;
  conversationId: string;
  fromName: string;
  savedAt: string;
}

// Per-conversation chat wallpapers — a subtle warm tint wash over the theme bg
// (works in light + dark, and message bubbles stay readable over it).
const WALLPAPERS: { id: string; tint: string | null }[] = [
  { id: 'default', tint: null },
  { id: 'terracotta', tint: WARM.terracotta },
  { id: 'ochre', tint: WARM.ochre },
  { id: 'sage', tint: WARM.sage },
  { id: 'dusk', tint: WARM.dusk },
  { id: 'plum', tint: WARM.plum },
  { id: 'rose', tint: WARM.roseClay },
];


// ─── Types ────────────────────────────────────────────────────────────────────

interface NormalizedMessage {
  id: string;
  senderId: string;
  content: string | null;
  createdAt: string;
  isRead: boolean;
  deletedAt: string | null;
  editedAt: string | null;
  kind: string;
  sharedEchoId: string | null;
  sharedEchoTitle: string | null;
  sharedEchoPreview: string | null;
  sharedEchoAuthor: string | null;
  mediaUrl: string | null;
  linkUrl: string | null;
  linkTitle: string | null;
  linkSubtitle: string | null;
  contactUserId: string | null;
  contactUsername: string | null;
  contactDisplayName: string | null;
  contactAvatarColor: string | null;
  contactAvatarUrl: string | null;
  replyToId: string | null;
  replyToContent: string | null;
  replyToSenderId: string | null;
  replyToKind: string | null;
  replyToDeleted: boolean;
  reactions: RemoteMessageReaction[];
  encrypted: boolean;
  unreadable: 'no_key' | 'failed' | null;
}

type ChatConversation = Conversation & {
  isGroup?: boolean;
  memberCount?: number;
};

function tryParsePayload(content: string | null): Record<string, unknown> | null {
  if (!content) return null;
  try {
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function firstUrl(text: string): string | null {
  return text.match(/https?:\/\/[^\s]+/i)?.[0] ?? null;
}

function urlHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatTime(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getDateLabel(dateStr: string): string {
  const d = new Date(dateStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const msgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today.getTime() - msgDay.getTime()) / (24 * 3600 * 1000));
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function isSameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate();
}

function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/**
 * Conversation streak (Snapchat-style): consecutive days where BOTH people sent
 * at least one message, anchored to today (or yesterday, so it survives until
 * you reply). A gentle daily reason to come back. Computed from loaded history,
 * so very long streaks past the first page are an approximation — fine for a
 * momentum signal.
 */
function conversationStreak(messages: NormalizedMessage[], myId: string): number {
  if (messages.length < 2) return 0;
  const days = new Map<string, { me: boolean; them: boolean }>();
  for (const m of messages) {
    if (m.deletedAt) continue;
    const key = localDayKey(new Date(m.createdAt));
    const e = days.get(key) ?? { me: false, them: false };
    if (m.senderId === myId) e.me = true; else e.them = true;
    days.set(key, e);
  }
  const isMutual = (d: Date) => {
    const e = days.get(localDayKey(d));
    return !!e && e.me && e.them;
  };
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (!isMutual(today) && !isMutual(yesterday)) return 0;
  const cursor = new Date(today);
  if (!isMutual(today)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  for (let i = 0; i < 730 && isMutual(cursor); i++) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function isGroupedWithPrev(msg: NormalizedMessage | undefined, prev: NormalizedMessage | undefined): boolean {
  if (!msg || !prev || msg.senderId !== prev.senderId) return false;
  if (prev.deletedAt || msg.deletedAt) return false;
  const gap = new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime();
  return gap < 3 * 60 * 1000;
}

function messageSearchText(message: NormalizedMessage): string {
  return [
    message.content,
    message.sharedEchoTitle,
    message.sharedEchoPreview,
    message.sharedEchoAuthor,
    message.linkUrl,
    message.linkTitle,
    message.linkSubtitle,
    message.contactDisplayName,
    message.contactUsername,
    message.kind === 'image' ? 'photo image picture' : '',
    message.kind === 'link' ? 'link url website' : '',
    message.kind === 'contact' ? 'contact profile user' : '',
  ].filter(Boolean).join(' ').toLowerCase();
}

// ─── EchoShareCard ────────────────────────────────────────────────────────────

function EchoShareCard({ title, preview, author }: { title: string; preview: string; author?: string }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{
      padding: 12, borderRadius: radius.card,
      backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
      marginTop: 4,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <Quotes color={colors.accent} size={ICON_SIZE.xs} />
        <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.small }} numberOfLines={1}>{title}</Text>
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 19 }} numberOfLines={3}>{preview}</Text>
      {author ? <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 6 }}>{ttx("From")} {author}</Text> : null}
    </View>
  );
}

function LinkShareCard({ url, title, subtitle }: { url: string; title?: string | null; subtitle?: string | null }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{
      padding: 12, borderRadius: radius.card,
      backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
      marginTop: 4, minWidth: 210,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <LinkSimple color={colors.accent} size={ICON_SIZE.sm} weight="bold" />
        <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.small, flex: 1 }} numberOfLines={1}>
          {title || urlHost(url)}
        </Text>
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.meta, lineHeight: 17 }} numberOfLines={2}>
        {subtitle || urlHost(url)}
      </Text>
      <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 6 }} numberOfLines={1}>
        {url}
      </Text>
    </View>
  );
}

function ContactShareCard({
  displayName, username, avatarColor, avatarUrl,
}: { displayName: string; username: string; avatarColor: string; avatarUrl?: string | null }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 11,
      padding: 12, borderRadius: radius.card,
      backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
      marginTop: 4, minWidth: 220,
    }}>
      <Avatar name={displayName} color={avatarColor} url={avatarUrl} size={42} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.label }} numberOfLines={1}>
          {displayName}
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }} numberOfLines={1}>
          @{username}
        </Text>
      </View>
      <UserCircle color={colors.accent} size={ICON_SIZE.md} weight="bold" />
    </View>
  );
}

// ─── ReplyCard ────────────────────────────────────────────────────────────────

function ReplyCard({
  content, kind, isDeleted, isMe,
}: { content: string | null; kind: string | null; isDeleted: boolean; isMe: boolean }) {
  const { colors, radius, fontSizes } = useTheme();
  // Inside your own bubble the quote sits on the accent, so its tones come from the colour readable on it.
  const own = ownBubbleTones(colors.onAccent);
  const preview = isDeleted
    ? 'Deleted message'
    : kind === 'image' ? (content?.trim() ? content.trim() : 'Photo')
    : kind === 'voice' ? 'Voice message'
    : kind === 'link' ? 'Link'
    : kind === 'contact' ? 'Contact'
    : (content ?? '').slice(0, 80);

  return (
    <View style={{
      paddingHorizontal: 10, paddingVertical: 6,
      borderRadius: radius.card - 4, marginBottom: 4,
      backgroundColor: isMe ? own.quoteBg : colors.surfaceHover,
      borderLeftWidth: 2.5, borderLeftColor: isMe ? own.quoteRule : colors.accent,
    }}>
      <Text style={{
        color: isMe ? own.text : colors.textSecondary,
        fontSize: fontSizes.meta, lineHeight: 16,
        fontStyle: isDeleted ? 'italic' : 'normal',
      }} numberOfLines={2}>
        {preview}
      </Text>
    </View>
  );
}

// ─── ReactionBar ─────────────────────────────────────────────────────────────

function ReactionBar({
  reactions, myUserId, isMe, onToggle,
}: {
  reactions: RemoteMessageReaction[];
  myUserId: string;
  isMe: boolean;
  onToggle: (reactionValue: string, hasReacted: boolean) => void;
}) {
  const { colors, radius, fontSizes } = useTheme();
  if (!reactions.length) return null;

  const grouped: Record<string, { count: number; hasReacted: boolean }> = {};
  for (const r of reactions) {
    if (!grouped[r.value]) grouped[r.value] = { count: 0, hasReacted: false };
    grouped[r.value].count++;
    if (r.userId === myUserId) grouped[r.value].hasReacted = true;
  }

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: -12, zIndex: 10, alignSelf: isMe ? 'flex-end' : 'flex-start' }}>
      {Object.entries(grouped).map(([val, { count, hasReacted }]) => (
        <Animated.View key={val} entering={ZoomIn.springify().damping(13).stiffness(240).mass(0.5)} layout={LinearTransition.springify()}>
          <Pressable
            onPress={() => onToggle(val, hasReacted)}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 3,
              paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.full,
              backgroundColor: hasReacted ? colors.accentMuted : colors.surface,
              borderWidth: 1, borderColor: hasReacted ? colors.accent : colors.border,
            }}
          >
            <Text style={{ fontSize: fontSizes.label }}>{val}</Text>
            {count > 1 && (
              <Text style={{ fontSize: fontSizes.caption, fontWeight: '600', color: hasReacted ? colors.accent : colors.textMuted }}>
                {count}
              </Text>
            )}
          </Pressable>
        </Animated.View>
      ))}
    </View>
  );
}

// ─── TypingDots ───────────────────────────────────────────────────────────────

function TypingDot({ delay, color }: { delay: number; color: string }) {
  const v = useSharedValue(0.35);
  React.useEffect(() => {
    v.value = withDelay(delay, withRepeat(withSequence(
      withTiming(1, { duration: 360 }),
      withTiming(0.35, { duration: 360 }),
    ), -1, false));
  }, [delay, v]);
  const style = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ scale: 0.75 + v.value * 0.45 }] }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }, style]} />;
}

function TypingDots() {
  const { colors } = useTheme();
  return (
    <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={{ paddingHorizontal: 16, paddingVertical: 6, alignItems: 'flex-start' }}>
      <View style={{
        flexDirection: 'row', gap: 5, alignItems: 'center',
        paddingHorizontal: 15, paddingVertical: 13,
        // Match the received-bubble shape (tail on the bottom-left).
        borderTopLeftRadius: 20, borderTopRightRadius: 20,
        borderBottomLeftRadius: 7, borderBottomRightRadius: 20,
        backgroundColor: colors.surfaceHover,
      }}>
        <TypingDot delay={0} color={colors.textMuted} />
        <TypingDot delay={160} color={colors.textMuted} />
        <TypingDot delay={320} color={colors.textMuted} />
      </View>
    </Animated.View>
  );
}

// ─── DateSeparator ────────────────────────────────────────────────────────────

function DateSeparator({ label }: { label: string }) {
  const { colors, fontSizes } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 14 }}>
      <Text style={{
        color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600',
        textTransform: 'uppercase', letterSpacing: 0.5,
      }}>
        {label}
      </Text>
    </View>
  );
}

// ─── PinnedMessageBanner ─────────────────────────────────────────────────────

function PinnedMessageBanner({
  content, kind, onUnpin,
}: { content: string | null; kind: string; onUnpin: () => void }) {
  const { colors, fontSizes } = useTheme();
  const label = kind === 'image'
    ? (content?.trim() ? content.trim() : 'Photo')
    : kind === 'voice'
      ? 'Voice'
      : kind === 'link'
        ? 'Link'
        : kind === 'contact'
          ? 'Contact'
          : (content ?? '');
  return (
    <Animated.View
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(140)}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 8,
        paddingHorizontal: 14, paddingVertical: 9,
        backgroundColor: colors.surface,
        borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
      }}
    >
      <PushPin color={colors.accent} size={ICON_SIZE.xs} weight="fill" />
      <Text style={{ flex: 1, color: colors.textSecondary, fontSize: fontSizes.meta }} numberOfLines={1}>
        <Text style={{ fontWeight: '700', color: colors.text }}>{ttx("Pinned:")} </Text>{label}
      </Text>
      <Pressable onPress={onUnpin} hitSlop={10}>
        <X color={colors.textMuted} size={ICON_SIZE.xs} />
      </Pressable>
    </Animated.View>
  );
}

// ─── VoiceBubble ─────────────────────────────────────────────────────────────

function fmtVoiceTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function VoiceBubble({ url, durationSec, isMe, pending, onLongPress, sessionToken }: {
  url: string;
  durationSec: number;
  isMe: boolean;
  pending: boolean;
  onLongPress: () => void;
  sessionToken?: string | null;
}) {
  const { colors, fontSizes } = useTheme();
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [speed, setSpeed] = useState(1);
  const playerRef = useRef<AudioPlayer | null>(null);
  const subRef = useRef<{ remove: () => void } | null>(null);

  // A stable per-message waveform derived from the audio URL.
  const bars = useMemo(() => {
    let seed = 0;
    for (let i = 0; i < url.length; i++) seed = (seed * 31 + url.charCodeAt(i)) & 0x7fffffff;
    const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 1000) / 1000; };
    return Array.from({ length: 26 }).map(() => 0.3 + rand() * 0.7);
  }, [url]);

  const cycleSpeed = () => {
    const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    try { playerRef.current?.setPlaybackRate(next); } catch { /* best effort */ }
  };

  useEffect(() => () => {
    subRef.current?.remove();
    playerRef.current?.remove();
  }, []);

  const stop = () => {
    subRef.current?.remove(); subRef.current = null;
    playerRef.current?.remove(); playerRef.current = null;
    setPlaying(false);
    setPosition(0);
  };

  const toggle = async () => {
    if (playing) { stop(); return; }
    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      const source = sessionToken ? { uri: url, headers: { Authorization: `Bearer ${sessionToken}` } } : { uri: url };
      const player = createAudioPlayer(source);
      subRef.current = player.addListener('playbackStatusUpdate', status => {
        if (typeof status.currentTime === 'number') setPosition(status.currentTime);
        if (playbackEnded(status)) stop();
      });
      try { player.setPlaybackRate(speed); } catch { /* best effort */ }
      player.play();
      playerRef.current = player;
      setPlaying(true);
    } catch {
      stop();
    }
  };

  // Your own voice bubble is filled with the accent, which can be white (Midnight, AMOLED): tones come from onAccent.
  const own = ownBubbleTones(colors.onAccent);
  const fg = isMe ? own.text : colors.text;
  const track = isMe ? own.track : (colors.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.1)');
  const fill = isMe ? own.text : colors.accent;
  const progress = durationSec > 0 ? Math.min(1, position / durationSec) : 0;

  return (
    <Pressable onLongPress={onLongPress} delayLongPress={350}>
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingHorizontal: 12, paddingVertical: 10,
        borderRadius: 20, minWidth: 190,
        backgroundColor: isMe ? colors.accent : colors.surfaceHover,
        opacity: pending ? 0.75 : 1,
      }}>
        <Pressable
          onPress={toggle}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause voice message' : 'Play voice message'}
          style={{
            width: 34, height: 34, borderRadius: 17,
            alignItems: 'center', justifyContent: 'center',
            backgroundColor: isMe ? own.chip : colors.accent + '22',
          }}
        >
          {playing
            ? <Pause color={fg} size={ICON_SIZE.sm} weight="fill" />
            : <Play color={isMe ? colors.onAccent : colors.accent} size={ICON_SIZE.sm} weight="fill" />}
        </Pressable>
        <View style={{ flex: 1, gap: 5 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', height: 22, gap: 2 }}>
            {bars.map((h, i) => {
              const played = (i + 0.5) / bars.length <= progress;
              return <View key={i} style={{ width: 2.5, borderRadius: 2, height: 5 + h * 16, backgroundColor: played ? fill : track }} />;
            })}
          </View>
          <Text style={{ color: isMe ? own.text : colors.textMuted, fontSize: fontSizes.caption, fontVariant: ['tabular-nums'] }}>
            {playing ? fmtVoiceTime(position) : fmtVoiceTime(durationSec)}
          </Text>
        </View>
        {playing || speed !== 1 ? (
          <Pressable onPress={cycleSpeed} hitSlop={6} accessibilityLabel={ttx("Playback speed")} style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 9, backgroundColor: isMe ? own.chip : colors.accent + '22' }}>
            <Text style={{ color: isMe ? colors.onAccent : colors.accent, fontSize: fontSizes.caption, fontWeight: '800' }}>{speed}×</Text>
          </Pressable>
        ) : (
          <Microphone color={isMe ? own.text : colors.textMuted} size={ICON_SIZE.xs} weight="fill" />
        )}
      </View>
    </Pressable>
  );
}

// ─── Rich text + emoji jumbo ─────────────────────────────────────────────────

/** How many emoji, and whether the message is nothing but emoji (→ jumbo). */
function emojiInfo(text: string): { only: boolean; count: number } {
  const trimmed = text.trim();
  const matches = trimmed.match(/\p{Extended_Pictographic}/gu);
  const count = matches?.length ?? 0;
  if (count === 0) return { only: false, count: 0 };
  const stripped = trimmed.replace(/\p{Extended_Pictographic}/gu, '').replace(/[️‍\s]/gu, '');
  return { only: stripped.length === 0, count };
}

type InlineSpan = { type: 'text' | 'bold' | 'italic' | 'strike' | 'code' | 'mention'; text: string };

/** Non-nested inline markdown + @mentions: **bold** *italic* ~~strike~~ `code` @user. */
function parseInline(text: string): InlineSpan[] {
  const parts: InlineSpan[] = [];
  const re = /(\*\*.+?\*\*|__.+?__|~~.+?~~|`.+?`|\*.+?\*|_.+?_|@[a-zA-Z0-9_]{2,})/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push({ type: 'text', text: text.slice(last, m.index) });
    const tok = m[0];
    if (tok.startsWith('@')) parts.push({ type: 'mention', text: tok });
    else if (tok.startsWith('**') || tok.startsWith('__')) parts.push({ type: 'bold', text: tok.slice(2, -2) });
    else if (tok.startsWith('~~')) parts.push({ type: 'strike', text: tok.slice(2, -2) });
    else if (tok.startsWith('`')) parts.push({ type: 'code', text: tok.slice(1, -1) });
    else parts.push({ type: 'italic', text: tok.slice(1, -1) });
    last = m.index + tok.length;
  }
  if (last < text.length) parts.push({ type: 'text', text: text.slice(last) });
  return parts;
}

function FormattedText({ content, color, size, onAccentBubble = false }: { content: string; color: string; size: number; onAccentBubble?: boolean }) {
  const { colors } = useTheme();
  const parts = useMemo(() => parseInline(content), [content]);
  // On your own bubble the accent is the fill, so a mention or `code` in the accent colour would be the bubble's own
  // colour on itself. There they take the text colour: a mention is told apart by its underline, code by its tint.
  const highlight = onAccentBubble ? color : colors.accent;
  const codeBackground = onAccentBubble
    ? ownBubbleTones(color).codeBg
    : (colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)');
  if (parts.length === 1 && parts[0].type === 'text') {
    return <Text style={{ color, fontSize: size, lineHeight: size * 1.38 }}>{content}</Text>;
  }
  return (
    <Text style={{ color, fontSize: size, lineHeight: size * 1.38 }}>
      {parts.map((p, i) => {
        if (p.type === 'bold') return <Text key={i} style={{ fontWeight: '800' }}>{p.text}</Text>;
        if (p.type === 'italic') return <Text key={i} style={{ fontStyle: 'italic' }}>{p.text}</Text>;
        if (p.type === 'strike') return <Text key={i} style={{ textDecorationLine: 'line-through' }}>{p.text}</Text>;
        if (p.type === 'code') return (
          <Text key={i} style={{ fontFamily: 'monospace', fontSize: size - 1, color: highlight, backgroundColor: codeBackground }}>{` ${p.text} `}</Text>
        );
        if (p.type === 'mention') return <Text key={i} style={{ color: highlight, fontWeight: '700', textDecorationLine: onAccentBubble ? 'underline' : 'none' }}>{p.text}</Text>;
        return <Text key={i}>{p.text}</Text>;
      })}
    </Text>
  );
}

// ─── Send effects ────────────────────────────────────────────────────────────

type EffectKind = 'confetti' | 'hearts';

/** Trigger words → a full-screen celebration, like iMessage screen effects. */
function detectEffect(text: string): EffectKind | null {
  const t = text.toLowerCase();
  if (/congrat|🎉|🎊|🥳|🎂|happy birthday|woohoo|let'?s go|nailed it|you did it/.test(t)) return 'confetti';
  if (/\bi love you\b|love you|love it|love this|😍|🥰|❤️|💕|💖|💗/.test(t)) return 'hearts';
  return null;
}

function EffectParticle({ x, emoji, delay, size, drift, kind }: { x: number; emoji: string; delay: number; size: number; drift: number; kind: EffectKind }) {
  const { height } = Dimensions.get('window');
  const progress = useSharedValue(0);
  React.useEffect(() => {
    progress.value = withDelay(delay, withTiming(1, { duration: 2200 }));
  }, [delay, progress]);
  const style = useAnimatedStyle(() => {
    const p = progress.value;
    const startY = kind === 'confetti' ? -50 : height + 50;
    const endY = kind === 'confetti' ? height + 50 : -60;
    return {
      transform: [
        { translateX: x + drift * p },
        { translateY: startY + (endY - startY) * p },
        { rotate: `${p * 360 * (kind === 'confetti' ? 1 : 0.25)}deg` },
      ],
      opacity: kind === 'hearts' ? 1 - p * 0.85 : (p < 0.85 ? 1 : Math.max(0, (1 - p) / 0.15)),
    };
  });
  return (
    <Animated.View style={[{ position: 'absolute', top: 0, left: 0 }, style]}>
      <Text style={{ fontSize: size }}>{emoji}</Text>
    </Animated.View>
  );
}

function MessageEffect({ kind, onDone }: { kind: EffectKind; onDone: () => void }) {
  const { width } = Dimensions.get('window');
  const set = kind === 'confetti' ? ['🎉', '🎊', '✨', '🎈', '⭐'] : ['❤️', '💕', '💖', '💗', '🥰'];
  const particles = useMemo(
    () => Array.from({ length: 22 }).map((_, i) => ({
      id: i,
      x: Math.random() * width,
      emoji: set[i % set.length],
      delay: Math.random() * 500,
      size: 20 + Math.random() * 18,
      drift: (Math.random() - 0.5) * 90,
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  React.useEffect(() => {
    const t = setTimeout(onDone, 2700);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <Animated.View pointerEvents="none" exiting={FadeOut.duration(300)} style={StyleSheet.absoluteFill}>
      {particles.map(p => <EffectParticle key={p.id} {...p} kind={kind} />)}
    </Animated.View>
  );
}

// ─── DMBubble ────────────────────────────────────────────────────────────────

function DMBubble({
  message, isMe, showReadReceipt, myUserId, groupedWithPrev, groupedWithNext, animate, translation, translating, saved,
  selectionMode, selected, onSelectToggle,
  onLongPress, onReactionToggle, onReplyPress, onImagePress, onSwipeReply, onRetry, quickReaction = '❤️', sessionToken,
}: {
  message: NormalizedMessage;
  isMe: boolean;
  quickReaction?: string;
  showReadReceipt: boolean;
  myUserId: string;
  groupedWithPrev: boolean;
  groupedWithNext: boolean;
  animate?: boolean;
  translation?: string;
  translating?: boolean;
  saved?: boolean;
  selectionMode?: boolean;
  selected?: boolean;
  onSelectToggle?: () => void;
  onLongPress: () => void;
  onReactionToggle: (val: string, hasReacted: boolean) => void;
  onReplyPress: (replyToId: string) => void;
  onImagePress?: (url: string) => void;
  onSwipeReply?: () => void;
  onRetry?: () => void;
  sessionToken?: string | null;
}) {
  const router = useRouter();
  const fontSizeSetting = useAppStore(s => s.fontSize);
  const { colors, radius, fontSizes } = useTheme();
  const textSize = ({ small: 14, medium: 16, large: 18 } as Record<string, number>)[fontSizeSetting] ?? 16;
  const isDeleted = !!message.deletedAt;
  const isFailed = message.id.startsWith('failed-');
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [message.mediaUrl]);

  // Swipe-to-reply: drag the bubble toward the center; past the threshold a
  // reply is armed and springs back. Own messages swipe left, others right.
  const tx = useSharedValue(0);
  const SWIPE_MAX = 72;
  const SWIPE_TRIGGER = 52;
  const canSwipe = !isDeleted && !isFailed && !message.id.startsWith('pending-') && !!onSwipeReply;
  const swipePan = Gesture.Pan()
    .enabled(canSwipe)
    .activeOffsetX(isMe ? [-16, 9999] : [-9999, 16])
    .failOffsetY([-14, 14])
    .onUpdate(e => {
      const raw = isMe ? Math.min(0, e.translationX) : Math.max(0, e.translationX);
      const capped = Math.max(-SWIPE_MAX, Math.min(SWIPE_MAX, raw));
      tx.value = capped;
    })
    .onEnd(() => {
      if (Math.abs(tx.value) >= SWIPE_TRIGGER && onSwipeReply) runOnJS(onSwipeReply)();
      tx.value = withSpring(0, { damping: 18, stiffness: 220 });
    });
  const swipeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }] }));
  const replyHintStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.abs(tx.value) / SWIPE_TRIGGER),
  }));

  // Double-tap a text bubble to toss a ❤️ — the beloved iMessage/IG gesture.
  // Scoped to text so it never fights the single-tap on media/link/echo cards.
  const isTextBubble = !!message.content && !['image', 'voice', 'echo', 'link', 'contact'].includes(message.kind);
  const hasHeart = message.reactions.some(r => r.value === quickReaction && r.userId === myUserId);
  const heartPop = useSharedValue(0);
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(280)
    .enabled(isTextBubble && !isDeleted && !isFailed)
    .onStart(() => {
      heartPop.value = withSpring(1, { damping: 10, stiffness: 260 }, () => {
        heartPop.value = withTiming(0, { duration: 320 });
      });
      runOnJS(onReactionToggle)(quickReaction, hasHeart);
    });
  const bubbleGesture = Gesture.Simultaneous(swipePan, doubleTap);
  const heartPopStyle = useAnimatedStyle(() => ({
    opacity: heartPop.value,
    transform: [{ scale: 0.6 + heartPop.value * 0.9 }],
  }));

  const bubbleBg = isMe ? colors.accent : colors.surfaceHover;
  // Your own bubble is filled with the accent, which is white in Midnight and AMOLED. This was a fixed white, so
  // what you sent was white on white there (1.0:1) and 1.7 to 2.5:1 on the other dark themes; onAccent is the
  // colour that is readable on whichever accent the theme or the person chose.
  const textColor = isMe ? colors.onAccent : colors.text;

  const renderContent = () => {
    if (isDeleted) {
      return (
        <View style={{
          paddingHorizontal: 14, paddingVertical: 10,
          borderRadius: radius.card, backgroundColor: colors.surface,
          borderWidth: 1, borderColor: colors.border,
        }}>
          <Text style={{ color: colors.textMuted, fontSize: textSize * 0.88, fontStyle: 'italic' }}>
            {ttx("This message was deleted")}
          </Text>
        </View>
      );
    }

    if (message.kind === 'image') {
      const caption = message.content?.trim();
      if (!message.mediaUrl || imageFailed) {
        return (
          <Pressable onLongPress={onLongPress} delayLongPress={350}>
            <View style={{
              width: 220,
              minHeight: 138,
              borderRadius: radius.card,
              padding: 14,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: isMe ? colors.accentMuted : colors.surfaceHover,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: isMe ? `${colors.accent}66` : colors.border,
            }}>
              {message.replyToId && (
                <ReplyCard
                  content={message.replyToContent}
                  kind={message.replyToKind}
                  isDeleted={message.replyToDeleted}
                  isMe={isMe}
                />
              )}
              <View style={{ width: 46, height: 46, borderRadius: radius.xl, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
                <Images color={colors.textMuted} size={ICON_SIZE.lg} weight="bold" />
              </View>
              <Text style={{ color: isMe ? colors.accent : colors.text, fontSize: fontSizes.label, fontWeight: '900', textAlign: 'center' }}>
                {ttx("Image unavailable")}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 17, textAlign: 'center', marginTop: 4 }}>
                {ttx("The preview could not be loaded.")}
              </Text>
              {caption ? (
                <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 18, textAlign: 'center', marginTop: 8 }} numberOfLines={2}>
                  {caption}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      }
      return (
        <Pressable
          onPress={() => onImagePress?.(message.mediaUrl!)}
          onLongPress={onLongPress}
          delayLongPress={350}
        >
          <View style={{
            borderRadius: radius.card,
            overflow: 'hidden',
            backgroundColor: caption ? (isMe ? bubbleBg : colors.surfaceHover) : 'transparent',
          }}>
            {message.replyToId && (
              <ReplyCard
                content={message.replyToContent}
                kind={message.replyToKind}
                isDeleted={message.replyToDeleted}
                isMe={isMe}
              />
            )}
            {message.mediaUrl.endsWith('.m3u8') ? (
              <View style={{
                width: 220,
                height: 165,
                borderRadius: radius.card,
                borderBottomLeftRadius: caption ? 0 : radius.card,
                borderBottomRightRadius: caption ? 0 : radius.card,
                overflow: 'hidden',
              }}>
                <HlsVideoPlayer
                  src={message.mediaUrl}
                  poster={message.mediaUrl.replace('.m3u8', '_thumb.jpg')}
                  headers={sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined}
                />
              </View>
            ) : (
              <Image
                source={sessionToken ? { uri: message.mediaUrl, headers: { Authorization: `Bearer ${sessionToken}` } } : { uri: message.mediaUrl }}
                onError={() => setImageFailed(true)}
                style={{
                  width: 220,
                  height: 165,
                  borderRadius: radius.card,
                  borderBottomLeftRadius: caption ? 0 : radius.card,
                  borderBottomRightRadius: caption ? 0 : radius.card,
                }}
                contentFit="cover"
                transition={200}
              />
            )}
            {caption ? (
              <View style={{ width: 220, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 }}>
                <FormattedText content={caption} color={textColor} size={textSize} onAccentBubble={isMe} />
              </View>
            ) : null}
          </View>
        </Pressable>
      );
    }

    // A capsule stays sealed until its unlock time. Without this branch the
    // bubble fell through to plain text and rendered the raw JSON payload —
    // the feature had a composer and a send path but nothing to display it.
    if (message.kind === 'capsule') {
      let sealedText = '';
      let unlockAt: number | null = null;
      try {
        const payload = JSON.parse(message.content ?? '{}');
        sealedText = typeof payload?.text === 'string' ? payload.text : '';
        unlockAt = payload?.unlockAt ? new Date(payload.unlockAt).getTime() : null;
      } catch {
        // Malformed payload: show it as sealed rather than leaking JSON.
      }
      const unlocked = unlockAt !== null && Date.now() >= unlockAt;
      const opensOn = unlockAt
        ? new Date(unlockAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
        : null;

      return (
        <Pressable
          onLongPress={onLongPress}
          accessibilityRole="text"
          accessibilityLabel={unlocked ? `Time capsule, opened. ${sealedText}` : `Sealed time capsule${opensOn ? `, opens ${opensOn}` : ''}`}
          style={{
            padding: 12,
            borderRadius: 16,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.accent,
            backgroundColor: colors.accentMuted,
            maxWidth: 280,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: unlocked ? 6 : 0 }}>
            <Hourglass color={colors.accent} size={ICON_SIZE.sm} weight="bold" />
            <Text style={{ color: colors.accent, fontSize: fontSizes.meta, fontWeight: '800' }}>
              {unlocked ? 'Time Capsule' : 'Sealed'}
            </Text>
          </View>
          {unlocked ? (
            <Text style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>{sealedText}</Text>
          ) : (
            <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, marginTop: 4 }}>
              {opensOn ? `Opens ${opensOn}` : 'Opens later'}
            </Text>
          )}
        </Pressable>
      );
    }

    if (message.kind === 'voice' && message.mediaUrl) {
      return (
        <VoiceBubble
          url={message.mediaUrl}
          durationSec={Number(message.content) || 0}
          isMe={isMe}
          pending={message.id.startsWith('pending-')}
          onLongPress={onLongPress}
          sessionToken={sessionToken}
        />
      );
    }

    if (message.kind === 'echo' && message.sharedEchoTitle) {
      return (
        <Pressable
          onPress={() => {
            if (message.sharedEchoId) router.push(`/thread/${message.sharedEchoId}`);
          }}
          onLongPress={onLongPress}
          delayLongPress={350}
        >
          <EchoShareCard
            title={message.sharedEchoTitle}
            preview={message.sharedEchoPreview ?? ''}
            author={message.sharedEchoAuthor ?? undefined}
          />
        </Pressable>
      );
    }

    if (message.kind === 'link' && message.linkUrl) {
      return (
        <Pressable
          onPress={() => void openExternalUrl(message.linkUrl)}
          onLongPress={onLongPress}
          delayLongPress={350}
        >
          <LinkShareCard
            url={message.linkUrl}
            title={message.linkTitle}
            subtitle={message.linkSubtitle}
          />
        </Pressable>
      );
    }

    if (message.kind === 'contact' && message.contactUsername && message.contactDisplayName) {
      return (
        <Pressable
          onPress={() => router.push(`/user/${message.contactUserId || message.contactUsername}`)}
          onLongPress={onLongPress}
          delayLongPress={350}
        >
          <ContactShareCard
            displayName={message.contactDisplayName}
            username={message.contactUsername}
            avatarColor={message.contactAvatarColor ?? colors.accent}
            avatarUrl={message.contactAvatarUrl}
          />
        </Pressable>
      );
    }

    if (message.content) {
      const emoji = emojiInfo(message.content);
      // Emoji-only messages go jumbo with no bubble, like iMessage.
      const jumbo = emoji.only && emoji.count <= 6 && !message.replyToId;
      if (jumbo) {
        return (
          <Pressable onLongPress={onLongPress} delayLongPress={350} style={{ paddingVertical: 2, paddingHorizontal: 2 }}>
            <Text style={{ fontSize: emoji.count <= 2 ? 46 : emoji.count <= 4 ? 36 : 30, lineHeight: emoji.count <= 2 ? 56 : 44 }}>
              {message.content}
            </Text>
          </Pressable>
        );
      }
      return (
        <Pressable onLongPress={onLongPress} delayLongPress={350}>
          <View style={{
            paddingHorizontal: 15, paddingVertical: 10,
            overflow: 'hidden',
            // Asymmetric corners give a speech-bubble tail toward the sender's
            // side, so even a one-word message reads as a bubble, not a circle.
            borderTopLeftRadius: isMe ? 20 : (groupedWithPrev ? 4 : 20),
            borderTopRightRadius: isMe ? (groupedWithPrev ? 4 : 20) : 20,
            borderBottomLeftRadius: isMe ? 20 : (groupedWithNext ? 4 : 7),
            borderBottomRightRadius: isMe ? (groupedWithNext ? 4 : 7) : 20,
            backgroundColor: bubbleBg,
          }}>

            {message.replyToId && (
              <ReplyCard
                content={message.replyToContent}
                kind={message.replyToKind}
                isDeleted={message.replyToDeleted}
                isMe={isMe}
              />
            )}
            <FormattedText content={message.content} color={textColor} size={textSize} onAccentBubble={isMe} />
          </View>
        </Pressable>
      );
    }

    return null;
  };

  return (
    <Animated.View
      entering={animate ? FadeInUp.springify().damping(19).stiffness(190).mass(0.55) : undefined}
      style={{ paddingVertical: groupedWithPrev ? 1 : 4, backgroundColor: selected ? colors.accentMuted : 'transparent' }}
    >
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
      {selectionMode && (
        <View style={{ marginRight: 10 }}>
          {selected ? <CheckCircle color={colors.accent} size={22} weight="fill" /> : <View style={{ width: 21, height: 21, borderRadius: 11, borderWidth: 2, borderColor: colors.textMuted }} />}
        </View>
      )}
      <View style={{ flex: 1, alignItems: isMe ? 'flex-end' : 'flex-start' }}>
      <GestureDetector gesture={bubbleGesture}>
        <Animated.View style={[{ maxWidth: '82%' }, swipeStyle]}>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: -6, alignSelf: 'center', zIndex: 5 }, heartPopStyle]}>
            {quickReaction === '❤️'
              ? <Heart color={BRAND.like} size={38} weight="fill" />
              : <Text style={{ fontSize: 34 }}>{quickReaction}</Text>}
          </Animated.View>
          {canSwipe && (
            <Animated.View
              pointerEvents="none"
              style={[{
                position: 'absolute',
                top: 0, bottom: 0,
                [isMe ? 'right' : 'left']: -34,
                justifyContent: 'center',
              }, replyHintStyle]}
            >
              <ArrowBendUpLeft color={colors.accent} size={18} weight="bold" />
            </Animated.View>
          )}
          {renderContent()}

          {(translation || translating) && (
            <Animated.View
              entering={FadeIn.duration(160)}
              style={{
                marginTop: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.lg,
                backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: `${colors.accent}40`,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 3 }}>
                <Translate color={colors.accent} size={ICON_SIZE.xs} weight="bold" />
                <Text style={{ color: colors.accent, fontSize: 9.5, fontWeight: '800', letterSpacing: 0.6 }}>{ttx("TRANSLATION")}</Text>
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: textSize - 1, lineHeight: (textSize - 1) * 1.35 }}>
                {translation || 'Translating…'}
              </Text>
            </Animated.View>
          )}

          {!isDeleted && message.reactions.length > 0 && (
            <ReactionBar
              reactions={message.reactions}
              myUserId={myUserId}
              isMe={isMe}
              onToggle={onReactionToggle}
            />
          )}
        </Animated.View>
      </GestureDetector>

      {isFailed ? (
        <Pressable onPress={onRetry} hitSlop={8}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3, marginHorizontal: 2 }}>
            <WarningCircle color={colors.danger} size={ICON_SIZE.xs} weight="fill" />
            <Text style={{ color: colors.danger, fontSize: fontSizes.caption, fontWeight: '700' }}>{ttx("Failed to send. Tap to retry")}</Text>
          </View>
        </Pressable>
      ) : !groupedWithNext && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3, marginHorizontal: 2 }}>
          {saved && <BookmarkSimple color={colors.accent} size={11} weight="fill" />}
          <Text style={{ color: colors.textMuted, fontSize: 10 }}>{formatTime(message.createdAt)}</Text>
          {message.editedAt && !isDeleted && (
            <Text style={{ color: colors.textMuted, fontSize: 10, fontStyle: 'italic' }}>{ttx("Edited")}</Text>
          )}
          {message.encrypted && !isDeleted && !message.unreadable && (
            <View accessible accessibilityLabel={ttx('End-to-end encrypted')}>
              <LockSimple color={colors.textMuted} size={10} weight="fill" />
            </View>
          )}
          {/* Delivery ticks: sending → delivered (grey ✓✓) → read (accent ✓✓). */}
          {isMe && !isDeleted && (
            message.id.startsWith('pending-')
              ? <Check color={colors.textMuted} size={ICON_SIZE.xs} weight="bold" />
              : (showReadReceipt && message.isRead)
                ? <Checks color={colors.accent} size={ICON_SIZE.xs} weight="bold" />
                : <Checks color={colors.textMuted} size={ICON_SIZE.xs} weight="bold" />
          )}
        </View>
      )}
      </View>
      {selectionMode && (
        <Pressable onPress={onSelectToggle} style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={selected ? 'Deselect message' : 'Select message'} />
      )}
    </View>
    </Animated.View>
  );
}

// ─── UnreadDivider ───────────────────────────────────────────────────────────

function UnreadDivider({ count, loading, onCatchUp }: { count?: number; loading?: boolean; onCatchUp?: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', gap: 9 }}>
      <Text style={{ color: colors.accent, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.6 }}>{ttx("NEW MESSAGES")}</Text>
      {false && (
        <View style={{ alignItems: 'center' }}>
          <AnimatedPressable
            onPress={onCatchUp}
            disabled={loading}
            haptic="light"
            scaleValue={0.96}
            accessibilityRole="button"
            accessibilityLabel={ttx("Catch me up on unread messages")}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 6,
              paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.full,
              backgroundColor: colors.accentMuted,
              borderWidth: 1, borderColor: `${colors.accent}55`,
            }}
          >
            {loading ? <ActivityIndicator size="small" color={colors.accent} /> : <Waveform color={colors.accent} size={ICON_SIZE.xs} weight="fill" />}
            <Text style={{ color: colors.accent, fontSize: 12.5, fontWeight: '800' }}>
              {ttx("Catch me up on")} {count} {ttx("message")}{count === 1 ? '' : 's'}
            </Text>
          </AnimatedPressable>
        </View>
      )}
    </View>
  );
}

// ─── StickerSheet ────────────────────────────────────────────────────────────

const EMOJI_RECENTS_KEY = 'chat:emojiRecents';

function StickerSheet({ visible, onSelect, onClose }: {
  visible: boolean;
  onSelect: (sticker: string) => void;
  onClose: () => void;
}) {
  const { colors, reduceAnimations, font, fontSizes } = useTheme();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState('recents');
  const [query, setQuery] = useState('');
  const [recents, setRecents] = useState<string[]>([]);

  React.useEffect(() => {
    if (visible) {
      const r = persistGet<string[]>(EMOJI_RECENTS_KEY, []);
      setRecents(Array.isArray(r) ? r : []);
      setCategory(r.length ? 'recents' : EMOJI_CATEGORIES[0].id);
      setQuery('');
    }
  }, [visible]);

  const pick = (emoji: string) => {
    const next = [emoji, ...recents.filter(e => e !== emoji)].slice(0, 32);
    setRecents(next);
    persistSet(EMOJI_RECENTS_KEY, next);
    onSelect(emoji);
    onClose();
  };

  const q = query.trim();
  const data: string[] = q
    ? searchEmoji(q)
    : category === 'recents'
      ? recents
      : (EMOJI_CATEGORIES.find(c => c.id === category)?.emojis ?? []);

  const tabs = [{ id: 'recents', icon: '🕐' }, ...EMOJI_CATEGORIES.map(c => ({ id: c.id, icon: c.icon }))];

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View entering={reduceAnimations ? undefined : FadeIn.duration(180)} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <Animated.View
        entering={reduceAnimations ? undefined : SlideInDown.duration(220)}
        exiting={reduceAnimations ? undefined : SlideOutDown.duration(160)}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
      >
        <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 14, paddingBottom: insets.bottom + 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, marginBottom: 10 }}>
            <Waveform color={colors.accent} size={ICON_SIZE.sm} weight="fill" />
            <Text style={{ color: colors.text, fontSize: fontSizes.body, ...font.displayBlack, marginLeft: 7, flex: 1 }}>{ttx("Emoji & Stickers")}</Text>
            <Pressable onPress={onClose} hitSlop={10}><X color={colors.textMuted} size={ICON_SIZE.md} /></Pressable>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, height: 40, borderRadius: 12, backgroundColor: colors.inputBg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.inputBorder }}>
            <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.sm} />
            <RNTextInput
              value={query}
              onChangeText={setQuery}
              placeholder={ttx("Search emoji")}
              placeholderTextColor={colors.textMuted}
              style={{ flex: 1, color: colors.text, fontSize: 15 }}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {query.length > 0 && <Pressable onPress={() => setQuery('')} hitSlop={8}><X color={colors.textMuted} size={ICON_SIZE.sm} /></Pressable>}
          </View>

          <FlashList 
            data={data}
            key={q ? 'search' : category}
            keyExtractor={(item, i) => `${item}-${i}`}
            numColumns={7}
            style={{ height: 250 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 8 }}
            ListEmptyComponent={
              <View style={{ alignItems: 'center', paddingVertical: 40 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.label }}>
                  {q ? 'No emoji found' : 'Your recent emoji show up here'}
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <Pressable
                onPress={() => pick(item)}
                accessibilityRole="button"
                accessibilityLabel={`Send ${item}`}
                style={({ pressed }) => ({ width: "14.2%", aspectRatio: 1, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1, transform: [{ scale: pressed ? 0.82 : 1 }] })}
              >
                <Text style={{ fontSize: 30 }}>{item}</Text>
              </Pressable>
            )}
          />

          {!q && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 10, gap: 2, alignItems: 'center' }} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingTop: 8 }}>
              {tabs.map(t => (
                <Pressable key={t.id} onPress={() => setCategory(t.id)} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 11, backgroundColor: category === t.id ? colors.accentMuted : 'transparent' }}>
                  <Text style={{ fontSize: fontSizes.title }}>{t.icon}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      </Animated.View>
    </Modal>
  );
}

// ─── ForwardSheet ────────────────────────────────────────────────────────────

function ForwardSheet({ visible, currentConversationId, onSelect, onClose }: {
  visible: boolean;
  currentConversationId: string | undefined;
  onSelect: (recipientId: string, displayName: string) => void;
  onClose: () => void;
}) {
  const { colors, reduceAnimations, fontSizes } = useTheme();
  const insets = useSafeAreaInsets();
  const { data: conversations = [] } = useRemoteConversations();
  const targets = conversations.filter(c => c.id !== currentConversationId && !c.archived && !c.isGroup && c.otherUserId);

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View
        entering={reduceAnimations ? undefined : FadeIn.duration(200)}
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.48)' }]}
      >
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <Animated.View
        entering={reduceAnimations ? undefined : SlideInDown.duration(220)}
        exiting={reduceAnimations ? undefined : SlideOutDown.duration(180)}
        style={{
          position: 'absolute', left: 0, right: 0, bottom: 0,
          maxHeight: 420,
          borderTopLeftRadius: 24, borderTopRightRadius: 24,
          backgroundColor: colors.surface,
          paddingBottom: Math.max(insets.bottom, 12) + 8,
          overflow: 'hidden',
        }}
      >
        <View style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 6 }}>
          <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border }} />
        </View>
        <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '800', paddingHorizontal: 20, paddingBottom: 10 }}>
          {ttx("Forward to…")}
        </Text>
        {targets.length === 0 ? (
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, paddingHorizontal: 20, paddingVertical: 18 }}>
            {ttx("No other conversations yet.")}
          </Text>
        ) : (
          <FlashList 
            data={targets}
            keyExtractor={c => c.id}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => { if (item.otherUserId) onSelect(item.otherUserId, item.otherDisplayName); onClose(); }}
                style={({ pressed }) => ({
                  flexDirection: 'row', alignItems: 'center', gap: 12,
                  paddingHorizontal: 20, paddingVertical: 12,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Avatar
                  name={item.otherDisplayName}
                  color={item.otherAvatarColor}
                  url={item.isGroup ? undefined : item.otherAvatarUrl}
                  size={40}
                >
                  {item.isGroup ? <Users color={ON_MEDIA} size={ICON_SIZE.sm} weight="fill" /> : undefined}
                </Avatar>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
                    {item.otherDisplayName}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }} numberOfLines={1}>
                    @{item.otherUsername}
                  </Text>
                </View>
                <ShareFat color={colors.accent} size={ICON_SIZE.sm} weight="fill" />
              </Pressable>
            )}
          />
        )}
      </Animated.View>
    </Modal>
  );
}

// ─── MessageActionSheet ───────────────────────────────────────────────────────

function MessageActionSheet({
  visible, message, isOwn, myUserId, isPinned,
  onClose, onCopy, onDelete, onReact, onReply, onEdit, onPin, onForward, onTranslate, onSmartReply, onSave, isSaved, onSelect, onReport,
}: {
  visible: boolean;
  message: NormalizedMessage | null;
  isOwn: boolean;
  myUserId: string;
  isPinned: boolean;
  isSaved: boolean;
  onSave: () => void;
  onSelect: () => void;
  onClose: () => void;
  onCopy: () => void;
  onDelete: () => void;
  onReact: (val: string, hasReacted: boolean) => void;
  onReply: () => void;
  onEdit: () => void;
  onPin: () => void;
  onForward: () => void;
  onTranslate: () => void;
  onSmartReply: () => void;
  onReport: () => void;
}) {
  const { colors, reduceAnimations, radius, fontSizes } = useTheme();
  const insets = useSafeAreaInsets();
  if (!message) return null;

  const isDeleted = !!message.deletedAt;
  const isText = message.kind === 'text' && !isDeleted;
  const isPending = message.id.startsWith('pending-') || message.id.startsWith('failed-');
  const previewLabel = isDeleted
    ? 'Deleted message'
    : message.kind === 'image'
      ? (message.content?.trim() || 'Photo')
      : message.kind === 'voice'
        ? 'Voice message'
        : message.kind === 'link'
          ? (message.linkTitle || message.linkUrl || 'Link')
          : message.kind === 'echo'
            ? (message.sharedEchoTitle || 'Shared post')
            : message.kind === 'contact'
              ? (message.contactDisplayName || 'Contact')
              : (message.content || 'Message');

  const runAndClose = (fn: () => void) => {
    fn();
    onClose();
  };

  const ActionButton = ({
    icon, label, destructive, accent, onPress, disabled,
  }: {
    icon: React.ReactNode;
    label: string;
    destructive?: boolean;
    accent?: boolean;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <Pressable
      onPress={() => runAndClose(onPress)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: '31.8%',
        minHeight: 72,
        borderRadius: radius.xl,
        paddingHorizontal: 8,
        paddingVertical: 10,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        opacity: disabled ? 0.38 : pressed ? 0.65 : 1,
        backgroundColor: accent
          ? colors.accentMuted
          : destructive
            ? `${colors.danger}18`
            : (colors.isDark ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.035)'),
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: accent ? `${colors.accent}66` : destructive ? `${colors.danger}55` : colors.border,
      })}
    >
      <View style={{
        width: 34,
        height: 34,
        borderRadius: radius.lg,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: accent
          ? `${colors.accent}22`
          : destructive
            ? `${colors.danger}18`
            : colors.surface,
      }}>
        {icon}
      </View>
      <Text
        style={{
          color: accent ? colors.accent : destructive ? colors.danger : colors.textSecondary,
          fontSize: 11.5,
          lineHeight: 14,
          fontWeight: '900',
          textAlign: 'center',
        }}
        numberOfLines={1}
        maxFontSizeMultiplier={1.15}
      >
        {label}
      </Text>
    </Pressable>
  );

  const actions = [
    !isDeleted ? {
      key: 'reply',
      label: 'Reply',
      icon: <ArrowBendUpLeft color={colors.text} size={ICON_SIZE.sm} weight="bold" />,
      onPress: onReply,
    } : null,
    isText ? {
      key: 'copy',
      label: 'Copy',
      icon: <Copy color={colors.text} size={ICON_SIZE.sm} weight="bold" />,
      onPress: onCopy,
    } : null,
    (isText && isTtsAvailable()) ? {
      key: 'speak',
      label: 'Read aloud',
      icon: <SpeakerHigh color={colors.text} size={ICON_SIZE.sm} weight="bold" />,
      onPress: () => { speak(message.content ?? '', { id: `dm:${message.id}` }); onClose(); },
    } : null,
    !isDeleted && !isPending ? {
      key: 'forward',
      label: 'Forward',
      icon: <ShareFat color={colors.text} size={ICON_SIZE.sm} weight="bold" />,
      onPress: onForward,
    } : null,
    !isDeleted ? {
      key: 'select',
      label: 'Select',
      icon: <Checks color={colors.text} size={ICON_SIZE.sm} weight="bold" />,
      onPress: onSelect,
    } : null,
    isText && isOwn ? {
      key: 'edit',
      label: 'Edit',
      icon: <PencilSimple color={colors.text} size={ICON_SIZE.sm} weight="bold" />,
      onPress: onEdit,
    } : null,
    isText ? {
      key: 'save',
      label: isSaved ? 'Unsave' : 'Save',
      icon: <BookmarkSimple color={isSaved ? colors.accent : colors.text} size={ICON_SIZE.sm} weight={isSaved ? 'fill' : 'bold'} />,
      onPress: onSave,
      accent: isSaved,
    } : null,
    !isDeleted ? {
      key: 'pin',
      label: isPinned ? 'Unpin' : 'Pin',
      icon: <PushPin color={isPinned ? colors.accent : colors.text} size={ICON_SIZE.sm} weight={isPinned ? 'fill' : 'bold'} />,
      onPress: onPin,
      accent: isPinned,
    } : null,
    !isOwn && !isDeleted ? {
      key: 'report',
      label: 'Report',
      icon: <Flag color={colors.danger} size={ICON_SIZE.sm} weight="bold" />,
      onPress: onReport,
      destructive: true,
    } : null,
    isOwn && !isDeleted ? {
      key: 'delete',
      label: 'Delete',
      icon: <Trash color={colors.danger} size={ICON_SIZE.sm} weight="bold" />,
      onPress: onDelete,
      destructive: true,
    } : null,
  ].filter(Boolean) as {
    key: string;
    label: string;
    icon: React.ReactNode;
    onPress: () => void;
    accent?: boolean;
    destructive?: boolean;
  }[];

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View
        entering={reduceAnimations ? undefined : FadeIn.duration(200)}
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.48)' }]}
      >
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>

      <Animated.View
        entering={reduceAnimations ? undefined : SlideInDown.duration(220)}
        exiting={reduceAnimations ? undefined : SlideOutDown.duration(180)}
        style={{
          position: 'absolute', left: 0, right: 0, bottom: 0,
          paddingHorizontal: 16,
          paddingBottom: Math.max(insets.bottom, 12) + 18,
        }}
      >
        <View style={{
          borderRadius: 28,
          overflow: 'hidden',
          backgroundColor: colors.surface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          shadowColor: SHADOW,
          shadowOpacity: 0.24,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: -8 },
        }}>
          <LinearGradient
            colors={[`${colors.accent}1F`, 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0.7 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <View style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 8 }}>
            <View style={{ width: 38, height: 4, borderRadius: 2, backgroundColor: colors.border }} />
          </View>

          <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
              <View style={{
                width: 42,
                height: 42,
                borderRadius: 16,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.accentMuted,
              }}>
                {isText
                  ? <ChatCircleText color={colors.accent} size={ICON_SIZE.md} weight="fill" />
                  : message.kind === 'image'
                    ? <Images color={colors.accent} size={ICON_SIZE.md} weight="bold" />
                    : message.kind === 'voice'
                      ? <Microphone color={colors.accent} size={ICON_SIZE.md} weight="fill" />
                      : <Waveform color={colors.accent} size={ICON_SIZE.md} weight="fill" />
                }
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '900' }} numberOfLines={1}>
                  {ttx("Message actions")}
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: 12.5, lineHeight: 17, marginTop: 2 }} numberOfLines={1}>
                  {previewLabel}
                </Text>
              </View>
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel={ttx("Close message actions")}
                hitSlop={8}
                style={({ pressed }) => ({
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <X color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
              </Pressable>
            </View>

            {!isDeleted && (
              <View style={{
                borderRadius: 22,
                backgroundColor: colors.isDark ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.035)',
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
                paddingVertical: 8,
                paddingHorizontal: 7,
                flexDirection: 'row',
                justifyContent: 'space-between',
              }}>
                {QUICK_REACTIONS.map(emoji => {
                  const alreadyReacted = message.reactions.some(r => r.value === emoji && r.userId === myUserId);
                  return (
                    <Pressable
                      key={emoji}
                      onPress={() => { onReact(emoji, alreadyReacted); onClose(); }}
                      accessibilityRole="button"
                      accessibilityLabel={`React ${emoji}`}
                      style={({ pressed }) => ({
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: alreadyReacted ? colors.accentMuted : 'transparent',
                        opacity: pressed ? 0.6 : 1,
                        borderWidth: alreadyReacted ? 1 : 0,
                        borderColor: colors.accent,
                      })}
                    >
                      <Text style={{ fontSize: 23 }}>{emoji}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            {/* isText && ( */ false && (
              <View style={{ flexDirection: 'row', gap: 9 }}>
                {!isOwn ? (
                  <Pressable
                    onPress={() => runAndClose(onSmartReply)}
                    accessibilityRole="button"
                    accessibilityLabel={ttx("Reply with the assistant")}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: 54,
                      borderRadius: radius.xl,
                      paddingHorizontal: 12,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 9,
                      backgroundColor: colors.accentMuted,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: `${colors.accent}66`,
                      opacity: pressed ? 0.68 : 1,
                    })}
                  >
                    <Waveform color={colors.accent} size={18} weight="fill" />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: colors.accent, fontSize: 13.5, fontWeight: '900' }} numberOfLines={1}>{ttx("Assistant reply")}</Text>
                      <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', marginTop: 1 }} numberOfLines={1}>{ttx("Draft in context")}</Text>
                    </View>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => runAndClose(onTranslate)}
                  accessibilityRole="button"
                  accessibilityLabel={ttx("Translate message")}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 54,
                    borderRadius: radius.xl,
                    paddingHorizontal: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 9,
                    backgroundColor: colors.isDark ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.035)',
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.border,
                    opacity: pressed ? 0.68 : 1,
                  })}
                >
                  <Translate color={colors.accent} size={18} weight="bold" />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: colors.text, fontSize: 13.5, fontWeight: '900' }} numberOfLines={1}>{ttx("Translate")}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', marginTop: 1 }} numberOfLines={1}>{ttx("Inline helper")}</Text>
                  </View>
                </Pressable>
              </View>
            )}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
              {actions.map(action => (
                <ActionButton
                  key={action.key}
                  icon={action.icon}
                  label={action.label}
                  onPress={action.onPress}
                  accent={action.accent}
                  destructive={action.destructive}
                />
              ))}
            </View>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

// ─── DMScreen ─────────────────────────────────────────────────────────────────

export interface DMViewProps {
  id: string;
  echoId?: string;
  echoTitle?: string;
  echoPreview?: string;
  echoAuthor?: string;
}

// Default route export: reads the id from the URL and renders the thread.
export default function DMScreen() {
  const p = useLocalSearchParams<{
    id: string;
    echoId?: string;
    echoTitle?: string;
    echoPreview?: string;
    echoAuthor?: string;
  }>();
  return (
    <DMView
      id={p.id}
      echoId={p.echoId}
      echoTitle={p.echoTitle}
      echoPreview={p.echoPreview}
      echoAuthor={p.echoAuthor}
    />
  );
}

// The conversation thread. Rendered as its own route (above) or embedded in the
// messages split-pane on iPad/Mac (id passed as a prop instead of a URL param).
function DMViewInner({ id, echoId, echoTitle, echoPreview, echoAuthor }: DMViewProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // While this thread is on screen its own DM pushes are redundant (the bubble
  // is already there), so the notification handler drops them. Opening it, or
  // coming back to the app with it open, is also the user reading what is
  // already in the tray and the inbox, so those go too.
  useFocusEffect(useCallback(() => {
    if (!id) return undefined;
    setActiveConversation(id);
    const settle = () => {
      void clearConversationNotifications(id);
      void dismissConversationNotifications(id);
    };
    settle();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') settle(); });
    return () => {
      sub.remove();
      clearActiveConversation(id);
    };
  }, [id]));

  const {
    conversations, getDMs, sendDM, markConversationRead,
    sendDMImage: sendLocalImage,
    sendDMLink: sendLocalLink,
    shareContactInDM,
    shareEchoInDM, userId,
  } = useAppStore();
  const hapticEnabled = useAppStore(s => s.hapticEnabled);
  const readReceipts = useAppStore(s => s.readReceipts);
  const autoReadMessages = useAppStore(s => s.autoReadMessages);
  const { colors, radius, isUserOnline, reduceAnimations, font, fontSizes } = useTheme();
  usePresenceUpdates(); // re-render when the other person comes or goes online

  const [text, setText] = useState(() => id ? persistGet<string>('chat:draft:' + id, '') : '');
  const [sharedPending, setSharedPending] = useState(Boolean(echoId));
  const [quickAction, setQuickAction] = useState<string | null>(null);
  const [replyLoading, setReplyLoading] = useState<string | null>(null);
  const [polishing, setPolishing] = useState<string | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [catchup, setCatchup] = useState<string | null>(null);
  const [catchupLoading, setCatchupLoading] = useState(false);
  const [effect, setEffect] = useState<EffectKind | null>(null);
  const lastEffectIdRef = useRef<string | null>(null);
  const lastReadIdRef = useRef<string | null>(null);
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [activeMessage, setActiveMessage] = useState<NormalizedMessage | null>(null);
  const [savedMsgs, setSavedMsgs] = useState<SavedMessage[]>(() => {
    const v = persistGet<SavedMessage[]>('chat:savedMessages', []);
    return Array.isArray(v) ? v : [];
  });
  const [showSaved, setShowSaved] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showWallpaper, setShowWallpaper] = useState(false);
  const [wallpaperId, setWallpaperId] = useState('default');
  const [actionSheetVisible, setActionSheetVisible] = useState(false);
  const [replyingTo, setReplyingTo] = useState<NormalizedMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<NormalizedMessage | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  // Count partner messages that land while you're scrolled up, so the
  // jump-to-bottom pill can say how many you'd be catching up on.
  const [newAwayCount, setNewAwayCount] = useState(0);
  const lastNewestIdRef = useRef<string | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [capsuleModalOpen, setCapsuleModalOpen] = useState(false);
  const [capsuleText, setCapsuleText] = useState('');
  const [capsuleDurationDays, setCapsuleDurationDays] = useState(7);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);

  // Voice recording
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const startVoiceRecording = useCallback(async () => {
    try {
      const { status } = await requestRecordingPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Microphone needed', 'Allow microphone access to send voice messages.');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setIsRecording(true);
      setRecordSec(0);
      recordTimerRef.current = setInterval(() => setRecordSec(s => s + 1), 1000);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {
      setIsRecording(false);
    }
  }, [recorder]);

  const finishVoiceRecording = useCallback(async (send: boolean) => {
    if (recordTimerRef.current) { clearInterval(recordTimerRef.current); recordTimerRef.current = null; }
    setIsRecording(false);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      const uri = recorder.uri;
      if (send && uri && recordSec >= 1) {
        sendVoiceDM.mutate({ uri, durationSec: recordSec, replyToId: replyingTo?.id });
        setReplyingTo(null);
      } else if (send) {
        // sub-second tap — treat as accidental
      }
    } catch {
      // recording failed — nothing to send
    }
    setRecordSec(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder, recordSec, replyingTo]);

  useEffect(() => () => {
    if (recordTimerRef.current) clearInterval(recordTimerRef.current);
  }, []);

  const listRef = useRef<any>(null);
  // Pin to the newest message on the very next frame instead of after an
  // arbitrary timeout — the outgoing bubble and the scroll land together, so a
  // send reads as instant rather than jumping a beat later.
  const scrollToBottom = useCallback((animated = true) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  }, []);

  // The keyboard shrinks the list from the bottom without scrolling it, so the newest
  // messages ended up under the message bar, cut off, instead of the thread moving
  // up with it. When the keyboard opens and the reader was at the newest messages,
  // keep them in view. Where they were is read before the keyboard moves anything:
  // on the touch that opens it, when the box is focused, and when it closes. Someone
  // reading further back is left where they are.
  const distFromBottomRef = useRef(0);
  const followKeyboardRef = useRef(true);
  const rememberNearBottom = useCallback(() => {
    followKeyboardRef.current = shouldFollowKeyboard(distFromBottomRef.current);
  }, []);
  const followTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      if (!followKeyboardRef.current) return;
      scrollToBottom(true);
      // The list estimates the height of messages it has not measured yet, so the
      // first scroll can stop a bubble short of the end. A second one, once the
      // messages near the bottom have been measured, lands on the real end.
      if (followTimerRef.current) clearTimeout(followTimerRef.current);
      followTimerRef.current = setTimeout(() => scrollToBottom(true), 350);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', rememberNearBottom);
    return () => {
      shown.remove();
      hidden.remove();
      if (followTimerRef.current) clearTimeout(followTimerRef.current);
    };
  }, [scrollToBottom, rememberNearBottom]);
  // Entrance motion: animate a bubble only the first time it renders AND only if
  // it arrived this session — so the initial load and scroll-back never replay.
  const animatedIds = useRef<Set<string>>(new Set());
  const openedAtRef = useRef(Date.now());
  const inputRef = useRef<RNTextInput>(null);
  const searchInputRef = useRef<RNTextInput>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const remote = isSupabaseRemote();
  const myId = userId ?? 'me';

  const [sessionToken, setSessionToken] = useState<string | null>(null);
  useEffect(() => {
    if (remote) {
      supabase.auth.getSession().then((res: any) => setSessionToken(res.data?.session?.access_token ?? null));
    }
  }, [remote]);

  // Per-conversation prefs (nickname, quick reaction, mark-unread).
  const [convPrefs, setConvPrefs] = useState<ConversationPrefs | null>(null);
  useEffect(() => {
    if (remote && id) fetchConversationPrefs(id).then(setConvPrefs).catch(() => {});
  }, [remote, id]);
  // Opening the thread clears any manual "mark as unread".
  useEffect(() => {
    if (remote && id && convPrefs?.markedUnread) void setDMPref(id, { marked_unread: false });
  }, [remote, id, convPrefs?.markedUnread]);
  const quickReaction = convPrefs?.quickReaction || '❤️';

  useEffect(() => {
    if (!id) return;
    setText(persistGet<string>('chat:draft:' + id, ''));
  }, [id]);

  useEffect(() => {
    if (!id || editingMessage) return;
    persistSet('chat:draft:' + id, text);
  }, [id, text, editingMessage]);

  // Dictation goes into the draft, never straight out to the other person. A
  // reply is the case where sending on a mis-transcription is least
  // recoverable, and the draft is already persisted by the effect above, so a
  // dictated message survives a backgrounded app the same way a typed one does.
  useVoiceScreenActions({
    composeText: (spoken) => {
      setText((prev) => (prev ? `${prev} ${spoken}` : spoken));
      return true;
    },
  });

  // Conversation resolution
  const localConversation = conversations.find(c => c.id === id);
  const { data: remoteConvData, isLoading: convLoading } = useRemoteConversation(
    remote && !localConversation ? id : undefined,
  );

  const conversation = useMemo<ChatConversation | null>(() => localConversation ?? (remoteConvData
    ? {
        id: remoteConvData.id,
        userId: remoteConvData.otherUserId ?? remoteConvData.id,
        username: remoteConvData.isGroup ? 'group' : remoteConvData.otherUsername,
        displayName: remoteConvData.otherDisplayName,
        avatarColor: remoteConvData.otherAvatarColor,
        avatarUrl: remoteConvData.otherAvatarUrl ?? undefined,
        isGroup: remoteConvData.isGroup,
        memberCount: remoteConvData.memberCount,
        isVerified: false,
        lastMessage: remoteConvData.lastMessage ?? '',
        lastMessageAt: remoteConvData.lastMessageAt ?? new Date().toISOString(),
        unreadCount: 0,
      }
    : null), [localConversation, remoteConvData]);

  const pinnedMessage = remoteConvData?.pinnedMessage ?? null;

  // Remote hooks
  const { data: remoteMessagePages, fetchNextPage, hasNextPage } = useRemoteMessages(remote ? id : undefined);
  // const hasNextPage = false;
  // const fetchNextPage = () => {};
  // Pages arrive newest-block-first ([newest 40, next-older 40, …]), each block
  // internally oldest→newest. Reverse the page order before flattening so the
  // full list reads oldest→newest top-to-bottom; this also puts newly fetched
  // older pages at the front (prepended above, matching maintainVisibleContent-
  // Position) and keeps the optimistic append at the very bottom.
  const remoteMessages = [...(remoteMessagePages?.pages ?? [])].reverse().flat();
  const isGroupConversation = !!conversation?.isGroup;
  // Look up who messages here are sealed to while the thread is being read, so
  // the first send is one request instead of three.
  useEffect(() => {
    if (!remote || !id || !userId || isGroupConversation) return;
    prefetchSendTargets(id, userId);
  }, [remote, id, userId, isGroupConversation]);
  const sendRemote = useSendRemoteDM(id, conversation?.userId ?? undefined, isGroupConversation);
  const sendImageDM = useSendImageDM(id, conversation?.userId ?? undefined, isGroupConversation);
  const sendVoiceDM = useSendVoiceDM(id, conversation?.userId ?? undefined, isGroupConversation);
  const sendLinkDM = useSendLinkDM(id, conversation?.userId ?? undefined, isGroupConversation);
  const sendContactDM = useSendContactDM(id, conversation?.userId ?? undefined, isGroupConversation);
  const sendEchoDM = useSendEchoDM(id, conversation?.userId ?? undefined, isGroupConversation);
  const editMessage = useEditMessage(id);
  const pinMessage = usePinMessage(id);
  const { mutate: doMarkRead } = useMarkRead();
  const { data: readMarker, isLoading: markerLoading } = useMyReadMarker(remote ? id : undefined);
  const deleteMessage = useDeleteMessage(id);
  const toggleReaction = useToggleReaction(id);
  const forwardMessage = useForwardMessage();
  const discardLocal = useDiscardLocalMessage(id);
  const claimClientId = useClaimDMClientId(id);
  const [forwardTarget, setForwardTarget] = useState<NormalizedMessage | null>(null);
  const { partnerIsTyping, sendTypingEvent } = useTypingIndicator(
    remote ? id : undefined,
    remote ? myId : undefined,
  );

  // Message normalization
  const localMessages = (id ? getDMs(id) : []) as DirectMessage[];

  const messages: NormalizedMessage[] = remote
    ? remoteMessages.map(m => {
        const payload = tryParsePayload(m.content);
        const contact = payload?.type === 'contact' ? payload : null;
        const url = (payload?.url as string | undefined) ?? (m.kind === 'link' && !contact ? firstUrl(m.content ?? '') : null);
        return {
          id: m.id,
          senderId: m.senderId,
          content: m.unreadable
            ? ttx(m.unreadable === 'no_key'
                ? 'Sent before you signed in on this device'
                : 'This message couldn’t be decrypted')
            : payload ? null : m.content,
          createdAt: m.createdAt,
          isRead: isReadForViewer({ senderId: m.senderId, createdAt: m.createdAt, readAt: m.readAt }, myId, readMarker),
          deletedAt: m.deletedAt,
          editedAt: m.editedAt,
          encrypted: m.encrypted ?? false,
          unreadable: m.unreadable ?? null,
          kind: payload?.type === 'capsule' ? 'capsule' : (contact ? 'contact' : m.kind),
          capsuleUnlockAt: payload?.type === 'capsule' ? payload.unlockAt : null,
          sharedEchoId: m.sharedEchoId,
          sharedEchoTitle: m.kind === 'echo'
            ? ((payload?.title as string | undefined) ?? (m.content ?? 'Shared post'))
            : null,
          sharedEchoPreview: m.kind === 'echo' ? ((payload?.preview as string | undefined) ?? null) : null,
          sharedEchoAuthor: m.kind === 'echo' ? ((payload?.author as string | undefined) ?? null) : null,
          mediaUrl: m.mediaUrl,
          linkUrl: url,
          linkTitle: (payload?.title as string | undefined) ?? (url ? urlHost(url) : null),
          linkSubtitle: (payload?.subtitle as string | undefined) ?? null,
          contactUserId: contact ? ((contact.userId as string | undefined) ?? null) : null,
          contactUsername: contact ? ((contact.username as string | undefined) ?? null) : null,
          contactDisplayName: contact ? ((contact.displayName as string | undefined) ?? null) : null,
          contactAvatarColor: contact ? ((contact.avatarColor as string | undefined) ?? null) : null,
          contactAvatarUrl: contact ? ((contact.avatarUrl as string | undefined) ?? null) : null,
          replyToId: m.replyToId,
          replyToContent: m.replyToContent,
          replyToSenderId: m.replyToSenderId,
          replyToKind: m.replyToKind,
          replyToDeleted: m.replyToDeleted,
          reactions: m.reactions,
        };
      })
    : localMessages.map(m => {
        const url = m.linkUrl ?? (m.kind === 'link' ? firstUrl(m.content) : null);
        return {
          id: m.id,
          senderId: m.senderId,
          content: m.kind === 'image' || m.kind === 'link' || m.kind === 'contact' ? null : m.content,
          createdAt: m.createdAt,
          isRead: m.isRead,
          deletedAt: null,
          editedAt: null,
          kind: m.kind ?? (m.sharedEchoTitle ? 'echo' : 'text'),
          sharedEchoId: m.sharedEchoId ?? null,
          sharedEchoTitle: m.sharedEchoTitle ?? null,
          sharedEchoPreview: m.sharedEchoPreview ?? null,
          sharedEchoAuthor: m.sharedEchoAuthor ?? null,
          mediaUrl: m.mediaUrl ?? null,
          linkUrl: url,
          linkTitle: m.linkTitle ?? (url ? urlHost(url) : null),
          linkSubtitle: m.linkSubtitle ?? null,
          contactUserId: m.contactUserId ?? null,
          contactUsername: m.contactUsername ?? null,
          contactDisplayName: m.contactDisplayName ?? null,
          contactAvatarColor: m.contactAvatarColor ?? null,
          contactAvatarUrl: m.contactAvatarUrl ?? null,
          replyToId: null,
          replyToContent: null,
          replyToSenderId: null,
          replyToKind: null,
          replyToDeleted: false,
          reactions: [],
          encrypted: false,
          unreadable: null,
        };
      });

  // Derived from the newest sealable message, not from a setting: if sending
  // stops sealing, the lock disappears for everyone at once.
  const conversationSealed = useMemo(() => {
    const newest = [...messages].reverse().find(m => !m.deletedAt && ['text', 'link', 'contact', 'echo', 'capsule'].includes(m.kind));
    return !!newest?.encrypted;
  }, [messages]);

  const explainEncryption = useCallback(() => {
    Alert.alert(
      ttx('End-to-end encrypted'),
      ttx('Messages with a lock can be read only by you and the person you’re talking to, not by EchoX. Photos, voice messages, group chats and older messages are not end-to-end encrypted.'),
    );
  }, []);

  usePresence(conversation && !conversation.isGroup ? [conversation.userId] : []);
  const presence = usePresenceStore(s => (conversation && !conversation.isGroup ? s.byUser[conversation.userId] : undefined));
  const presenceText = presencePhrase(presence);
  const online = conversation && !conversation.isGroup && conversation.userId ? isUserOnline(conversation.userId) : false;
  const streak = useMemo(
    () => (conversation && !conversation.isGroup ? conversationStreak(messages, myId) : 0),
    [messages, myId, conversation],
  );

  // Play a screen effect when a fresh celebratory message arrives from them.
  useEffect(() => {
    const newest = messages[messages.length - 1];
    if (!newest || newest.senderId === myId || newest.deletedAt || !newest.content) return;
    if (lastEffectIdRef.current === newest.id) return;
    lastEffectIdRef.current = newest.id;
    if (new Date(newest.createdAt).getTime() < openedAtRef.current - 2000) return;
    const fx = detectEffect(newest.content);
    if (fx) setEffect(fx);
  }, [messages, myId]);

  // Auto-read incoming messages aloud while the conversation is open (opt-in) —
  // hands-free messaging. Only fresh, text messages from the other person.
  useEffect(() => {
    if (!autoReadMessages || !isTtsAvailable()) return;
    const newest = messages[messages.length - 1];
    if (!newest || newest.senderId === myId || newest.deletedAt || !newest.content) return;
    if (newest.kind !== 'text') return; // skip image / voice / echo payloads
    if (lastReadIdRef.current === newest.id) return;
    lastReadIdRef.current = newest.id;
    if (new Date(newest.createdAt).getTime() < openedAtRef.current - 2000) return; // not history
    speak(newest.content, { id: `dm:${newest.id}` });
  }, [messages, myId, autoReadMessages]);

  // Track unread arrivals while scrolled up; clear the moment you reach bottom.
  useEffect(() => {
    const newest = messages[messages.length - 1];
    if (!newest) return;
    if (lastNewestIdRef.current === null) { lastNewestIdRef.current = newest.id; return; }
    if (newest.id !== lastNewestIdRef.current) {
      lastNewestIdRef.current = newest.id;
      if (!isAtBottom && newest.senderId !== myId) setNewAwayCount(c => c + 1);
    }
  }, [messages, isAtBottom, myId]);

  useEffect(() => { if (isAtBottom) setNewAwayCount(0); }, [isAtBottom]);

  // Group members power @mention autocomplete.
  useEffect(() => {
    if (remote && isGroupConversation && id) {
      fetchGroupMembers(id).then(setGroupMembers).catch(() => setGroupMembers([]));
    }
  }, [remote, isGroupConversation, id]);

  const mentionMatch = isGroupConversation ? /(?:^|\s)@(\w*)$/.exec(text) : null;
  const mentionResults = mentionMatch
    ? groupMembers
        .filter(mem => mem.userId !== myId)
        .filter(mem => {
          const q = mentionMatch[1].toLowerCase();
          return !q || mem.username.toLowerCase().includes(q) || mem.displayName.toLowerCase().includes(q);
        })
        .slice(0, 6)
    : [];
  const insertMention = (mem: GroupMember) => {
    setText(t => t.replace(/@\w*$/, `@${mem.username} `));
    inputRef.current?.focus();
  };

  useEffect(() => { recordAppOpen('dm'); }, []);
  useEffect(() => { if (id) setWallpaperId(persistGet<string>('chat:wallpaper:' + id, 'default')); }, [id]);
  const applyWallpaper = (wid: string) => { setWallpaperId(wid); if (id) persistSet('chat:wallpaper:' + id, wid); };
  const wallpaperTint = WALLPAPERS.find(w => w.id === wallpaperId)?.tint ?? null;

  const searchTerm = searchQuery.trim().toLowerCase();
  const visibleMessages = searchTerm
    ? messages.filter(message => messageSearchText(message).includes(searchTerm))
    : messages;
  const searchMatchCount = searchTerm ? visibleMessages.length : 0;

  // Snapshot where the unread block starts, once, before mark-read wipes the
  // flags — this anchors the "New messages" divider for the whole visit.
  const firstUnreadIdRef = useRef<string | null>(null);
  const unreadSnapshotTaken = useRef(false);
  useEffect(() => {
    if (unreadSnapshotTaken.current || messages.length === 0 || markerLoading) return;
    unreadSnapshotTaken.current = true;
    const firstUnread = messages.find(m => !m.isRead && m.senderId !== myId && !m.deletedAt);
    firstUnreadIdRef.current = firstUnread?.id ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, markerLoading]);

  // Effects
  useEffect(() => {
    if (id) markConversationRead(id);
  }, [id, markConversationRead]);

  const markingReadRef = useRef(false);
  useEffect(() => {
    if (!remote || !id || markingReadRef.current || markerLoading) return;
    const hasUnread = visibleMessages.some(m => m.senderId !== myId && !m.isRead);
    if (hasUnread) {
      markingReadRef.current = true;
      doMarkRead(id, {
        onSettled: () => {
          setTimeout(() => { markingReadRef.current = false; }, 1000);
        }
      });
    }
  }, [remote, id, visibleMessages, myId, doMarkRead, markerLoading]);

  // Echo sharing
  useEffect(() => {
    if (!id || !echoId || !echoTitle || !sharedPending || !conversation) return;
    if (!remote) {
      shareEchoInDM(id, {
        id: String(echoId),
        userId: conversation.userId,
        username: conversation.username,
        displayName: conversation.displayName,
        avatarColor: conversation.avatarColor,
        isVerified: !!conversation.isVerified,
        prompt: String(echoTitle),
        response: String(echoPreview ?? ''),
        likes: 0, isLiked: false, isBookmarked: false, isReposted: false,
        repostCount: 0, commentCount: 0, viewCount: 0, hashtags: [],
        createdAt: new Date().toISOString(),
        editorialTitle: String(echoTitle),
        authorNote: String(echoPreview ?? ''),
      }, `Thought you'd like this post from ${echoAuthor ?? conversation.displayName}.`);
      setSharedPending(false);
      return;
    }
    sendEchoDM.mutate({
      echo: {
        id: String(echoId),
        title: String(echoTitle),
        preview: echoPreview ? String(echoPreview) : undefined,
        author: echoAuthor ? String(echoAuthor) : undefined,
      },
      intro: `Thought you'd like this post from ${echoAuthor ?? conversation.displayName}.`,
    }, {
      onError: error => alertSendFailed(error, 'Failed to share post. Please try again.'),
    });
    setSharedPending(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedPending, echoId, remote, conversation?.id]);

  useEffect(() => {
    return () => { if (typingTimer.current) clearTimeout(typingTimer.current); };
  }, []);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 80);
    }
  }, [searchOpen]);

  // Handlers
  const [gatekeeperBypassed, setGatekeeperBypassed] = useState(false);
  const handleSend = useCallback(() => {
    const content = text.trim();
    if (!content || !id) return;

    // AI Gatekeeper Mock
    const isRecipientBusy = false; // AI Gatekeeper disabled for E2E // Mock busy users
    if (isRecipientBusy && !gatekeeperBypassed && !editingMessage) {
      Alert.alert(
        `${conversation?.displayName || 'They'} might be busy`,
        `${conversation?.displayName || 'They'} recently set their Aura to "Deep work". Is this urgent?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Send Anyway', onPress: () => { setGatekeeperBypassed(true); setTimeout(handleSend, 50); } }
        ]
      );
      return;
    }
    setGatekeeperBypassed(false);

    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setText('');
    setQuickAction(null);

    if (editingMessage) {
      if (remote) editMessage.mutate(
        { messageId: editingMessage.id, content },
        { onError: () => Alert.alert('Error', 'Failed to edit message. Please try again.') },
      );
      setEditingMessage(null);
      return;
    }

    const replyToId = replyingTo?.id;
    setReplyingTo(null);
    // iMessage-style screen effect on celebratory sends.
    const fx = detectEffect(content);
    if (fx) setEffect(fx);
    const link = firstUrl(content);

    if (link && content === link) {
      const title = urlHost(link);
      if (remote) {
        sendLinkDM.mutate({ url: link, title, replyToId }, {
          onError: error => {
            setText(content);
            alertSendFailed(error, 'Link failed to send. Please try again.');
          },
        });
      } else {
        sendLocalLink(id, link, title);
      }
    } else if (remote) {
      sendRemote.mutate({ content, replyToId, clientId: claimClientId(content, replyToId) }, {
        onError: error => {
          setText(content);
          alertSendFailed(error, 'Message failed to send. Please try again.');
        },
      });
    } else {
      sendDM(id, content);
    }
    scrollToBottom();
  }, [text, id, hapticEnabled, remote, sendRemote, claimClientId, sendDM, editingMessage, editMessage, replyingTo, sendLinkDM, sendLocalLink, scrollToBottom]);

  const sendSticker = useCallback((sticker: string) => {
    if (!id) return;
    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const fx = detectEffect(sticker);
    if (fx) setEffect(fx);
    if (remote) {
      sendRemote.mutate({ content: sticker, clientId: claimClientId(sticker) }, { onError: error => alertSendFailed(error, 'Failed to send sticker. Please try again.') });
    } else {
      sendDM(id, sticker);
    }
    scrollToBottom();
  }, [id, hapticEnabled, remote, sendRemote, claimClientId, sendDM, scrollToBottom]);

  const sendPickedImage = useCallback((asset: ImagePicker.ImagePickerAsset) => {
    setAttachmentMenuOpen(false);
    setImageUploading(true);
    const caption = text.trim();
    if (caption) setText('');
    try {
      if (remote) {
        sendImageDM.mutate({
          uri: asset.uri,
          mimeType: asset.mimeType ?? 'image/jpeg',
          replyToId: replyingTo?.id,
          caption: caption || undefined,
        }, {
          onSettled: () => {
            setImageUploading(false);
            setReplyingTo(null);
            scrollToBottom();
          },
          onError: error => Alert.alert(
            'Image failed',
            error instanceof Error ? error.message : 'Failed to send image. Please try again.',
          ),
        });
      } else if (id) {
        sendLocalImage(id, asset.uri);
        setImageUploading(false);
        setReplyingTo(null);
        scrollToBottom();
      }
    } catch {
      setImageUploading(false);
    }
  }, [sendImageDM, replyingTo, remote, id, sendLocalImage, text, scrollToBottom]);

  const handlePickImage = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Photo library access is required to send images.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (result.canceled || !result.assets[0]) return;
    sendPickedImage(result.assets[0]);
  }, [sendPickedImage]);

  const handleTakePhoto = useCallback(async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Camera access is required to take and send photos.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.78,
    });
    if (result.canceled || !result.assets[0]) return;
    sendPickedImage(result.assets[0]);
  }, [sendPickedImage]);

  const handleShareContact = useCallback(() => {
    if (!id || !conversation || conversation.isGroup || !conversation.userId) return;
    setAttachmentMenuOpen(false);
    const contact = {
      userId: conversation.userId,
      username: conversation.username,
      displayName: conversation.displayName,
      avatarColor: conversation.avatarColor,
      avatarUrl: conversation.avatarUrl ?? null,
    };
    const replyToId = replyingTo?.id;
    setReplyingTo(null);
    if (remote) {
      sendContactDM.mutate({ contact, replyToId }, {
        onError: error => alertSendFailed(error, 'Contact failed to send. Please try again.'),
      });
    } else {
      shareContactInDM(id, conversation);
    }
    scrollToBottom();
  }, [id, conversation, replyingTo, remote, sendContactDM, shareContactInDM, scrollToBottom]);

  const handleSendLinkFromComposer = useCallback(() => {
    const link = firstUrl(text.trim());
    if (!id || !link) {
      Alert.alert('Paste a link first', 'Paste a URL in the message box, then tap Link.');
      return;
    }
    setAttachmentMenuOpen(false);
    setText('');
    setQuickAction(null);
    const replyToId = replyingTo?.id;
    setReplyingTo(null);
    const title = urlHost(link);
    if (remote) {
      sendLinkDM.mutate({ url: link, title, replyToId }, {
        onError: error => {
          setText(link);
          alertSendFailed(error, 'Link failed to send. Please try again.');
        },
      });
    } else {
      sendLocalLink(id, link, title, userUrl(conversation?.username ?? ''));
    }
    scrollToBottom();
  }, [text, id, replyingTo, remote, sendLinkDM, sendLocalLink, conversation?.username, scrollToBottom]);

  const handleLongPress = useCallback((message: NormalizedMessage) => {
    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setActiveMessage(message);
    setActionSheetVisible(true);
  }, [hapticEnabled]);

  const savedIdSet = useMemo(() => new Set(savedMsgs.filter(s => s.conversationId === id).map(s => s.id)), [savedMsgs, id]);
  const conversationSaved = useMemo(() => savedMsgs.filter(s => s.conversationId === id), [savedMsgs, id]);

  const handleToggleSave = useCallback(() => {
    const m = activeMessage;
    if (!m || !m.content || !id) return;
    setSavedMsgs(prev => {
      const exists = prev.some(s => s.id === m.id);
      const next = exists
        ? prev.filter(s => s.id !== m.id)
        : [{ id: m.id, content: m.content!, conversationId: id, fromName: m.senderId === myId ? 'You' : (conversation?.displayName ?? 'Them'), savedAt: new Date().toISOString() }, ...prev].slice(0, 200);
      persistSet('chat:savedMessages', next);
      return next;
    });
    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [activeMessage, id, myId, conversation, hapticEnabled]);

  const enterSelection = useCallback((seedId: string) => {
    setSelectionMode(true);
    setSelectedIds([seedId]);
  }, []);
  const exitSelection = useCallback(() => { setSelectionMode(false); setSelectedIds([]); }, []);
  const toggleSelect = useCallback((mid: string) => {
    setSelectedIds(prev => prev.includes(mid) ? prev.filter(x => x !== mid) : [...prev, mid]);
  }, []);
  const bulkCopy = useCallback(() => {
    const texts = messages.filter(m => selectedIds.includes(m.id) && m.content).map(m => m.content);
    if (texts.length) void import('react-native').then(({ Share }) => Share.share({ message: texts.join('\n\n') }));
    exitSelection();
  }, [messages, selectedIds, exitSelection]);
  const bulkDelete = useCallback(() => {
    if (!remote) { exitSelection(); return; }
    const own = messages.filter(m => selectedIds.includes(m.id) && m.senderId === myId && !m.deletedAt);
    if (!own.length) { exitSelection(); return; }
    void confirmAction({
      title: `Delete ${own.length} message${own.length === 1 ? '' : 's'}?`,
      message: 'This cannot be undone.',
      confirmLabel: 'Delete',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      own.forEach(m => deleteMessage.mutate(m.id)); exitSelection();
    });
  }, [remote, messages, selectedIds, myId, deleteMessage, exitSelection]);

  const handleCopy = useCallback(() => {
    if (activeMessage?.content) {
      void import('react-native').then(({ Share }) => Share.share({ message: activeMessage.content! }));
    }
  }, [activeMessage]);

  const handleDelete = useCallback(() => {
    if (!activeMessage || !remote) return;
    deleteMessage.mutate(activeMessage.id);
  }, [activeMessage, remote, deleteMessage]);

  const handleReact = useCallback((reactionValue: string, hasReacted: boolean) => {
    if (!activeMessage || !remote) return;
    toggleReaction.mutate({ messageId: activeMessage.id, reactionValue, hasReacted });
  }, [activeMessage, remote, toggleReaction]);

  const handleReply = useCallback(() => {
    if (!activeMessage) return;
    setReplyingTo(activeMessage);
    setEditingMessage(null);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [activeMessage]);

  const handleEdit = useCallback(() => {
    if (!activeMessage || activeMessage.kind !== 'text' || !activeMessage.content) return;
    setEditingMessage(activeMessage);
    setReplyingTo(null);
    setText(activeMessage.content);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [activeMessage]);

  const handlePin = useCallback(() => {
    if (!activeMessage || !remote) return;
    const isCurrentlyPinned = pinnedMessage?.id === activeMessage.id;
    pinMessage.mutate({ messageId: isCurrentlyPinned ? null : activeMessage.id });
  }, [activeMessage, remote, pinMessage, pinnedMessage]);

  const handleUnpin = useCallback(() => {
    if (!remote) return;
    pinMessage.mutate({ messageId: null });
  }, [remote, pinMessage]);

  const handleTextChange = useCallback((t: string) => {
    setText(t);
    if (!remote || !t.length) return;
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => sendTypingEvent(), 1500);
  }, [remote, sendTypingEvent]);

  // Smart replies: read the actual conversation and stream a contextual
  // suggestion into the composer (the "Echo is writing" effect), so the chips
  // feel like magic instead of canned starters. Falls back to a static starter
  // offline. This is Echo's edge — helping you say the right thing in a DM.
  const generateSmartReply = useCallback(async (intent: string) => {
    if (replyLoading) return;
    setQuickAction(intent);
    setReplyLoading(intent);
    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const them = conversation?.displayName ?? 'them';
    // Sealed messages never go to the model: the prompt is sent to echo-ai on
    // the server, which would put their plaintext exactly where E2EE says it
    // cannot be. Same rule as handleTranslate.
    const recent = messages.filter(m => !m.deletedAt && m.content && !m.encrypted).slice(-8);
    const transcript = recent
      .map(m => `${m.senderId === myId ? 'Me' : them}: ${m.content}`)
      .join('\n');
    const instruction: Record<string, string> = {
      followup: `Write one short, natural follow-up question that continues this chat. Casual, friendly, no quotes.`,
      summary: `Write a brief reply from "Me" sharing my perspective on the latest message. One or two sentences, casual, no quotes.`,
      draft: `Write a thoughtful, warm reply from "Me" to the latest message. One or two sentences, casual, no quotes.`,
    };
    const task = instruction[intent] ?? instruction.draft;
    const prompt = transcript
      ? `Help me reply in a private chat with ${them}. Recent conversation:\n\n${transcript}\n\n${task} Output only the message text, nothing else.`
      : `Help me open a friendly private chat with ${them}. Write one warm, casual opening message. Output only the message text, nothing else.`;
    let acc = '';
    try {
      await streamEchoAI({
        message: prompt,
        onEvent: e => {
          if (e.type === 'text_delta') { acc += e.delta; setText(acc.replace(/^["']|["']$/g, '').trimStart()); }
        },
      });
      const cleaned = acc.replace(/^["']|["']$/g, '').trim();
      setText(cleaned || (QUICK_STARTERS[intent] ?? ''));
      if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      setText(QUICK_STARTERS[intent] ?? '');
      showToast('Couldn’t reach the assistant. Starter added', 'Offline');
    } finally {
      setReplyLoading(null);
      inputRef.current?.focus();
    }
  }, [replyLoading, conversation, messages, myId, hapticEnabled]);

  // "Catch me up": summarize the unread messages from the other person. The
  // retention superpower — open a busy thread and Echo tells you what you missed.
  const unreadPartnerMsgs = useMemo(() => {
    const firstId = firstUnreadIdRef.current;
    if (!firstId) return [] as NormalizedMessage[];
    const idx = messages.findIndex(m => m.id === firstId);
    if (idx < 0) return [] as NormalizedMessage[];
    // Plaintext only; see generateSmartReply.
    return messages.slice(idx).filter(m => m.senderId !== myId && !m.deletedAt && m.content && !m.encrypted);
  }, [messages, myId]);

  const handleCatchUp = useCallback(async () => {
    if (catchupLoading || unreadPartnerMsgs.length === 0) return;
    setCatchup('');
    setCatchupLoading(true);
    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const them = conversation?.displayName ?? 'they';
    const transcript = unreadPartnerMsgs.map(m => `${them}: ${m.content}`).join('\n');
    let acc = '';
    try {
      await streamEchoAI({
        message: `Summarize what ${them} said in these unread messages — 2-4 short bullet points, capturing any questions or things I need to act on. Be concise and friendly.\n\n${transcript}`,
        onEvent: e => { if (e.type === 'text_delta') { acc += e.delta; setCatchup(acc.trimStart()); } },
      });
      setCatchup(acc.trim() || 'Nothing much to catch up on.');
    } catch {
      setCatchup(null);
      showToast('Couldn’t summarize right now', 'Offline');
    } finally {
      setCatchupLoading(false);
    }
  }, [catchupLoading, unreadPartnerMsgs, conversation, hapticEnabled]);

  // Tone/polish: rewrite the current draft in a chosen voice, streamed back into
  // the composer. Echo helps you say it better before you hit send.
  const polishDraft = useCallback(async (tone: string) => {
    const draft = text.trim();
    if (!draft || polishing) return;
    setPolishing(tone);
    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const how: Record<string, string> = {
      warmer: 'Make it warmer and friendlier',
      shorter: 'Make it shorter and more concise',
      funnier: 'Make it more playful and lightly funny',
      fix: 'Fix spelling, grammar, and punctuation only',
    };
    const prompt = `Rewrite the following chat message. ${how[tone] ?? how.fix}. Keep my meaning and casual voice. Output only the rewritten message, no quotes or notes:\n\n${draft}`;
    let acc = '';
    try {
      await streamEchoAI({
        message: prompt,
        onEvent: e => { if (e.type === 'text_delta') { acc += e.delta; setText(acc.replace(/^["']|["']$/g, '').trimStart()); } },
      });
      setText(acc.replace(/^["']|["']$/g, '').trim() || draft);
      if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      setText(draft);
      showToast('Couldn’t reach the assistant', 'Offline');
    } finally {
      setPolishing(null);
    }
  }, [text, polishing, hapticEnabled]);

  // Inline AI translation — tap Translate on a message; the result streams in
  // and renders under the bubble. Tap again to hide.
  const handleTranslate = useCallback(async (msg: NormalizedMessage) => {
    // A sealed message stays on the device; translation runs on the server.
    if (!msg.content || msg.encrypted) return;
    if (translations[msg.id]) {
      setTranslations(prev => { const next = { ...prev }; delete next[msg.id]; return next; });
      return;
    }
    setTranslatingId(msg.id);
    if (hapticEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    let acc = '';
    try {
      await streamEchoAI({
        message: `Translate the following message to English. If it is already English, translate it to Spanish instead. Output only the translation, no quotes or notes:\n\n${msg.content}`,
        onEvent: e => { if (e.type === 'text_delta') { acc += e.delta; setTranslations(prev => ({ ...prev, [msg.id]: acc.trim() })); } },
      });
      setTranslations(prev => ({ ...prev, [msg.id]: acc.trim() || '-' }));
    } catch {
      showToast('Couldn’t translate right now', 'Offline');
      setTranslations(prev => { const next = { ...prev }; delete next[msg.id]; return next; });
    } finally {
      setTranslatingId(null);
    }
  }, [translations, hapticEnabled]);

  const cancelComposerExtra = useCallback(() => {
    setReplyingTo(null);
    setEditingMessage(null);
    setText('');
    setQuickAction(null);
  }, []);

  // Build list data with date separators + the unread divider
  type ListRow =
    | { type: 'message'; msg: NormalizedMessage; groupedWithPrev: boolean; groupedWithNext: boolean }
    | { type: 'date'; label: string }
    | { type: 'unread' };

  const listData: ListRow[] = useMemo(() => {
    const data: ListRow[] = [];
    visibleMessages.forEach((msg, i) => {
      const prev = visibleMessages[i - 1];
      const next = visibleMessages[i + 1];
      if (!prev || !isSameDay(msg.createdAt, prev.createdAt)) {
        data.push({ type: 'date', label: getDateLabel(msg.createdAt) });
      }
      if (!searchTerm && msg.id === firstUnreadIdRef.current) {
        data.push({ type: 'unread' });
      }
      data.push({ 
        type: 'message', 
        msg, 
        groupedWithPrev: isGroupedWithPrev(msg, prev),
        groupedWithNext: isGroupedWithPrev(next, msg)
      });
    });
    return data;
  }, [visibleMessages, searchTerm]);

  const memoizedFlashList = useMemo(() => {
    if (!conversation) return null;
    return (
      <FlashList<ListRow> 
        ref={listRef}
        data={listData}
        getItemType={(item) => item.type}
        keyExtractor={(item, i) => item.type === 'date' ? `date-${i}` : item.type === 'unread' ? 'unread-divider' : item.msg.id}
        contentContainerStyle={{ paddingVertical: 10 }}
        showsVerticalScrollIndicator={false}
        initialScrollIndex={listData.length > 0 ? listData.length - 1 : undefined}
        onStartReached={() => { if (hasNextPage) void fetchNextPage(); }}
        onStartReachedThreshold={0.25}
        // @ts-ignore FlashList typing doesn't include maintainVisibleContentPosition but it works natively on iOS
        maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
        onScroll={e => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          const distFromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
          distFromBottomRef.current = distFromBottom;
          setIsAtBottom(distFromBottom < 80);
        }}
        scrollEventThrottle={16}
        ListFooterComponent={partnerIsTyping ? <TypingDots /> : null}
        ListEmptyComponent={searchTerm ? (
          <View style={{ alignItems: 'center', paddingVertical: 42, paddingHorizontal: 24 }}>
            <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.xl} />
            <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '700', marginTop: 12 }}>
              {ttx("No messages found")}
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, textAlign: 'center', marginTop: 5 }}>
              {ttx("Try a different word, link, contact, or photo search.")}
            </Text>
          </View>
        ) : conversation ? (
          <Animated.View entering={FadeIn.duration(300)} style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36, gap: 14 }}>
            <Avatar
              name={conversation.displayName}
              color={conversation.avatarColor}
              url={conversation.isGroup ? undefined : conversation.avatarUrl}
              size={78}
            >
              {conversation.isGroup ? <Users color={ON_MEDIA} size={30} weight="fill" /> : undefined}
            </Avatar>
            <Text style={{ color: colors.text, ...font.displayBlack, fontSize: 23, textAlign: 'center', letterSpacing: -0.3 }}>
              {conversation.isGroup ? conversation.displayName : `Say hi to ${conversation.displayName}`}
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, lineHeight: 21, textAlign: 'center', maxWidth: 300 }}>
              {conversation.isGroup
                ? 'This is the start of the group. Send something to get it going.'
                : 'The start of your conversation. Send the first message, the assistant can help you find the words.'}
            </Text>
          </Animated.View>
        ) : null}
        renderItem={({ item }) => {
          if (item.type === 'date') return <DateSeparator label={item.label} />;
          if (item.type === 'unread') return <UnreadDivider count={unreadPartnerMsgs.length} loading={catchupLoading} onCatchUp={handleCatchUp} />;
          const { msg, groupedWithPrev, groupedWithNext } = item;
          const firstAppearance = !animatedIds.current.has(msg.id);
          if (firstAppearance) animatedIds.current.add(msg.id);
          const isFresh = new Date(msg.createdAt).getTime() > openedAtRef.current - 2000;
          return (
            <DMBubble
              message={msg}
              isMe={remote ? msg.senderId === myId : msg.senderId === 'me'}
              quickReaction={quickReaction}
              animate={firstAppearance && isFresh}
              translation={translations[msg.id]}
              translating={translatingId === msg.id}
              saved={savedIdSet.has(msg.id)}
              selectionMode={selectionMode}
              selected={selectedIds.includes(msg.id)}
              sessionToken={sessionToken}
              onSelectToggle={() => toggleSelect(msg.id)}
              showReadReceipt={readReceipts}
              myUserId={myId}
              groupedWithPrev={groupedWithPrev}
              groupedWithNext={groupedWithNext}
              onLongPress={() => handleLongPress(msg)}
              onReactionToggle={(val, hasReacted) => {
                if (!remote) return;
                toggleReaction.mutate({ messageId: msg.id, reactionValue: val, hasReacted });
              }}
              onReplyPress={replyId => {
                const idx = listData.findIndex(r => r.type === 'message' && r.msg.id === replyId);
                if (idx >= 0) listRef.current?.scrollToIndex({ index: idx, animated: true });
              }}
              onImagePress={setImagePreviewUrl}
              onSwipeReply={remote ? () => { setEditingMessage(null); setReplyingTo(msg); } : undefined}
              onRetry={remote && msg.id.startsWith('failed-') && msg.kind === 'text' && msg.content ? () => {
                discardLocal(msg.id);
                // Same id as the failed attempt: if that one landed late, this
                // counts as sent instead of delivering the message twice.
                sendRemote.mutate({ content: msg.content!, replyToId: msg.replyToId ?? undefined, clientId: clientIdOfFailedDM(msg.id)! });
              } : undefined}
            />
          );
        }}
      />
    );
  }, [listData, isAtBottom, partnerIsTyping, searchTerm, conversation, unreadPartnerMsgs.length, catchupLoading, translations, translatingId, savedIdSet, selectionMode, selectedIds, readReceipts, myId, quickReaction, remote, hasNextPage, fetchNextPage]);

  // Loading / not found
  if (!conversation) {
    if (remote && convLoading) {
      return (
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <BackButton fallback={'/messages'} />
          </View>
          <FeedCardSkeleton /><FeedCardSkeleton /><FeedCardSkeleton />
        </SafeAreaView>
      );
    }
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>{ttx("Conversation not found")}</Text>
        <Pressable onPress={() => safeBack('/messages')}>
          <Text style={{ color: colors.accent, fontWeight: '600' }}>{ttx("Go back")}</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const canSend = editingMessage
    ? text.trim().length > 0 && text.trim() !== editingMessage.content
    : text.trim().length > 0 || imageUploading;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: colors.bg }}>

      {wallpaperTint && (
        <LinearGradient
          colors={[`${wallpaperTint}2B`, `${wallpaperTint}12`, 'transparent']}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      )}

      {/* Header */}
      <View style={{
        flexDirection: 'row', alignItems: 'center',
        paddingHorizontal: 16, paddingVertical: 12,
        borderBottomWidth: 1, borderBottomColor: colors.border,
      }}>
        <BackButton fallback={'/messages'} />

        <Pressable
          onPress={() => router.push(`/chat-details/${id}`)}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
          accessibilityRole="button"
          accessibilityLabel={ttx("Chat details")}
        >
          <View style={{ marginRight: 10 }}>
            <Avatar
              name={conversation.displayName ?? '?'}
              color={conversation.avatarColor}
              url={conversation.isGroup ? undefined : conversation.avatarUrl}
              size={40}
              online={online}
            >
              {conversation.isGroup ? <Users color={ON_MEDIA} size={ICON_SIZE.sm} weight="fill" /> : undefined}
            </Avatar>
          </View>

          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.body }} numberOfLines={1}>
                {(convPrefs && conversation.userId ? convPrefs.nicknames[conversation.userId] : undefined) || conversation.displayName}
              </Text>
              {conversation.isVerified && <SealCheck color={colors.accent} size={ICON_SIZE.xs} weight="fill" />}
              {conversationSealed && !conversation.isGroup && (
                <Pressable onPress={explainEncryption} hitSlop={8} accessibilityRole="button" accessibilityLabel={ttx('End-to-end encrypted')}>
                  <LockSimple color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" />
                </Pressable>
              )}
              {streak >= 2 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 1, backgroundColor: colors.accentMuted, borderRadius: radius.full, paddingHorizontal: 7, paddingVertical: 2 }}>
                  <Flame color={colors.accent} size={11} weight="fill" />
                  <Text style={{ color: colors.accent, fontSize: 11.5, fontWeight: '800' }}>{streak}</Text>
                </View>
              )}
            </View>
            <Text style={{
              color: partnerIsTyping ? colors.accent : online ? colors.success : colors.textMuted,
              fontSize: fontSizes.meta,
              fontWeight: partnerIsTyping ? '600' : '400',
            }}>
              {conversation.isGroup
                ? (partnerIsTyping ? 'someone is typing…' : `${conversation.memberCount ?? 1} members · tap to manage`)
                : partnerIsTyping ? 'typing…' : presenceText ? ttx(presenceText) : `@${conversation.username}`}
            </Text>
          </View>
        </Pressable>

      </View>

      {searchOpen && (
        <Animated.View
          entering={FadeIn.duration(150)}
          exiting={FadeOut.duration(100)}
          style={{
            paddingHorizontal: 14,
            paddingVertical: 9,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.border,
            backgroundColor: colors.bg,
          }}
        >
          <View style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 42,
            paddingHorizontal: 12,
            borderRadius: radius.card,
            backgroundColor: colors.inputBg,
            borderWidth: 1,
            borderColor: colors.inputBorder,
          }}>
            <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.sm} />
            <RNTextInput
              ref={searchInputRef}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={ttx("Search this conversation")}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ flex: 1, color: colors.text, fontSize: 15, paddingVertical: 9 }}
            />
            {searchTerm ? (
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700' }}>
                {searchMatchCount}
              </Text>
            ) : null}
          </View>
        </Animated.View>
      )}

      {/* Pinned message */}
      {pinnedMessage && (
        <PinnedMessageBanner
          content={pinnedMessage.content}
          kind={pinnedMessage.kind}
          onUnpin={handleUnpin}
        />
      )}

      {/* Echo context banner */}
      {echoTitle && !sharedPending ? (
        <Animated.View
          entering={reduceAnimations ? undefined : FadeIn.duration(200)}
          style={{
            paddingHorizontal: 16, paddingVertical: 10,
            borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
            backgroundColor: colors.surface,
            flexDirection: 'row', alignItems: 'center', gap: 8,
          }}
        >
          <Waveform color={colors.accent} size={ICON_SIZE.xs} weight="fill" />
          <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, flex: 1 }} numberOfLines={1}>
            <Text style={{ fontWeight: '700', color: colors.text }}>{ttx("Assistant:")} </Text>
            {echoTitle}
          </Text>
        </Animated.View>
      ) : null}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
      >

        {/* Message list */}
        {memoizedFlashList}

        {/* Jump to bottom pill — grows to show how many new messages landed
            while you were reading back, and springs in so it reads as an event. */}
        {!isAtBottom && (
          <Animated.View
            entering={ZoomIn.springify().damping(15).stiffness(200)}
            exiting={FadeOut.duration(120)}
            layout={LinearTransition.springify().damping(18)}
            style={{ position: 'absolute', bottom: 80, right: 16, zIndex: 10 }}
          >
            <AnimatedPressable
              onPress={() => { setNewAwayCount(0); scrollToBottom(); }}
              scaleValue={0.9}
              haptic="light"
              accessibilityRole="button"
              accessibilityLabel={newAwayCount > 0 ? `${newAwayCount} new messages, jump to latest` : 'Jump to latest'}
              style={{
                height: 36, borderRadius: 18,
                paddingHorizontal: newAwayCount > 0 ? 12 : 0,
                width: newAwayCount > 0 ? undefined : 36,
                flexDirection: 'row', gap: 6,
                backgroundColor: colors.accent,
                alignItems: 'center', justifyContent: 'center',
                shadowColor: SHADOW, shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
              }}
            >
              <ArrowFatLinesUp color={colors.onAccent} size={ICON_SIZE.sm} weight="fill" style={{ transform: [{ rotate: '180deg' }] }} />
              {newAwayCount > 0 && (
                <Text style={{ color: colors.onAccent, fontSize: 12.5, fontWeight: '900', fontVariant: ['tabular-nums'] }}>
                  {newAwayCount} {ttx("new")}
                </Text>
              )}
            </AnimatedPressable>
          </Animated.View>
        )}

        {/* Reply / Edit composer banner */}
        {(replyingTo || editingMessage) && (
          <Animated.View
            entering={FadeIn.duration(150)}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 10,
              paddingHorizontal: 14, paddingVertical: 9,
              backgroundColor: colors.surface,
              borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border,
            }}
          >
            {editingMessage
              ? <PencilSimple color={colors.accent} size={ICON_SIZE.sm} weight="fill" />
              : <ArrowBendUpLeft color={colors.accent} size={ICON_SIZE.sm} weight="fill" />
            }
            <Text style={{ flex: 1, color: colors.textSecondary, fontSize: fontSizes.small }} numberOfLines={1}>
              {editingMessage ? 'Editing message' : (replyingTo?.content?.slice(0, 60) ?? 'Message')}
            </Text>
            <Pressable onPress={cancelComposerExtra} hitSlop={10}>
              <X color={colors.textMuted} size={ICON_SIZE.sm} />
            </Pressable>
          </Animated.View>
        )}

        {/* @mention autocomplete */}
        {mentionResults.length > 0 && (
          <View style={{ maxHeight: 210, marginHorizontal: 12, marginBottom: 6, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {mentionResults.map(mem => (
                <Pressable
                  key={mem.userId}
                  onPress={() => insertMention(mem)}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 9, opacity: pressed ? 0.6 : 1 })}
                >
                  <Avatar name={mem.displayName} color={mem.avatarColor} url={mem.avatarUrl ?? undefined} size={32} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '700' }} numberOfLines={1}>{mem.displayName}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }} numberOfLines={1}>@{mem.username}</Text>
                  </View>
                  {mem.role === 'admin' && <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '800' }}>{ttx("ADMIN")}</Text>}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Tone / polish — offered while you have a draft */}
        {/* text.trim().length > 1 && mentionResults.length === 0 && ( */ false && (
          <View style={{ paddingHorizontal: 16, paddingTop: 6 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
              {[{ id: 'warmer', label: 'Warmer' }, { id: 'shorter', label: 'Shorter' }, { id: 'funnier', label: 'Funnier' }, { id: 'fix', label: 'Fix' }].map(t => {
                const busy = polishing === t.id;
                return (
                  <AnimatedPressable
                    key={t.id}
                    onPress={() => void polishDraft(t.id)}
                    disabled={!!polishing}
                    scaleValue={0.95}
                    haptic="light"
                    accessibilityRole="button"
                    accessibilityLabel={`Rewrite ${t.label}`}
                    style={{
                      flexDirection: 'row', alignItems: 'center', gap: 5,
                      paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.full,
                      opacity: polishing && !busy ? 0.5 : 1,
                      backgroundColor: colors.surface,
                      borderWidth: 1, borderColor: colors.border,
                    }}
                  >
                    {busy
                      ? <ActivityIndicator size="small" color={colors.accent} />
                      : <Waveform color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" />}
                    <Text style={{ color: colors.textSecondary, fontSize: fontSizes.meta, fontWeight: '600' }} numberOfLines={1}>{t.label}</Text>
                  </AnimatedPressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Quick starters */}
        {/* !composerFocused && !editingMessage && !replyingTo && text.trim().length === 0 && ( */ false && (
          <View style={{ paddingHorizontal: 16, paddingTop: 6 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {Object.entries({ followup: 'Follow-up', summary: 'Your take', draft: 'Draft' }).map(([key, label]) => {
                const busy = replyLoading === key;
                const disabled = !!replyLoading && !busy;
                return (
                  <AnimatedPressable
                    key={key}
                    onPress={() => void generateSmartReply(key)}
                    disabled={!!replyLoading}
                    scaleValue={0.95}
                    haptic="light"
                    accessibilityRole="button"
                    accessibilityLabel={`Assistant:  ${label}`}
                    style={{
                      flexDirection: 'row', alignItems: 'center', gap: 5,
                      paddingHorizontal: 12, paddingVertical: 7,
                      borderRadius: radius.full, flexShrink: 1,
                      opacity: disabled ? 0.5 : 1,
                      backgroundColor: quickAction === key ? colors.accentMuted : colors.surface,
                      borderWidth: 1, borderColor: quickAction === key ? colors.accent : colors.border,
                    }}
                  >
                    {busy
                      ? <ActivityIndicator size="small" color={colors.accent} />
                      : <Waveform color={quickAction === key ? colors.accent : colors.textMuted} size={ICON_SIZE.xs} weight="fill" />
                    }
                    <Text style={{
                      color: quickAction === key ? colors.accent : colors.textSecondary,
                      fontSize: fontSizes.meta, fontWeight: '600',
                    }} numberOfLines={1}>
                      {busy ? 'Assistant…' : label}
                    </Text>
                  </AnimatedPressable>
                );
              })}
            </View>
          </View>
        )}

        {!editingMessage && attachmentMenuOpen && (
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(100)}
            style={{
              paddingHorizontal: 12,
              paddingTop: 8,
            }}
          >
            <View style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 8,
              padding: 10,
              borderRadius: 22,
              backgroundColor: colors.surface,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.border,
            }}>
              {[
                { key: 'stickers', label: 'Stickers', icon: <Waveform color={colors.accent} size={ICON_SIZE.sm} weight="fill" />, onPress: () => { setAttachmentMenuOpen(false); setStickerOpen(true); } },
                { key: 'camera', label: 'Camera', icon: <Camera color={colors.accent} size={ICON_SIZE.sm} weight="bold" />, onPress: handleTakePhoto },
                { key: 'gallery', label: 'Gallery', icon: <Images color={colors.accent} size={ICON_SIZE.sm} weight="bold" />, onPress: handlePickImage },
                ...(!conversation?.isGroup ? [{ key: 'contact', label: 'Contact', icon: <UserCircle color={colors.accent} size={ICON_SIZE.sm} weight="bold" />, onPress: handleShareContact }] : []),
                { key: 'link', label: 'Link', icon: <LinkSimple color={colors.accent} size={ICON_SIZE.sm} weight="bold" />, onPress: handleSendLinkFromComposer },
                { key: 'capsule', label: 'Time Capsule', icon: <Hourglass color={colors.accent} size={ICON_SIZE.sm} weight="bold" />, onPress: () => { setAttachmentMenuOpen(false); setCapsuleModalOpen(true); } },
              ].map(action => (
                <Pressable
                  key={action.key}
                  onPress={action.onPress}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  style={({ pressed }) => ({
                    width: '31%',
                    minHeight: 68,
                    borderRadius: radius.xl,
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 7,
                    backgroundColor: colors.isDark ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.035)',
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.border,
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <View style={{ width: 34, height: 34, borderRadius: radius.lg, backgroundColor: colors.accentMuted, alignItems: 'center', justifyContent: 'center' }}>
                    {action.icon}
                  </View>
                  <Text style={{ color: colors.textSecondary, fontSize: 11.5, lineHeight: 14, fontWeight: '900', textAlign: 'center' }} numberOfLines={1}>
                    {action.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Animated.View>
        )}

        {/* Input bar */}
        <View style={{
          flexDirection: 'row', alignItems: 'center',
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: Math.max(12, Platform.OS === 'ios' ? 12 : insets.bottom + 12),
          backgroundColor: colors.bg,
          gap: 12,
        }}>
          {isRecording ? (
            <>
              {/* Recording strip */}
              <Pressable
                onPress={() => void finishVoiceRecording(false)}
                accessibilityRole="button"
                accessibilityLabel={ttx("Cancel recording")}
                style={{
                  width: 40, height: 40, borderRadius: 20,
                  alignItems: 'center', justifyContent: 'center',
                  backgroundColor: colors.surface,
                  borderWidth: 1, borderColor: colors.border,
                }}
              >
                <X color={colors.textSecondary} size={18} />
              </Pressable>
              <View style={{
                flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10,
                paddingHorizontal: 14,
                backgroundColor: colors.inputBg,
                borderWidth: 1, borderColor: colors.danger + 'AA',
                borderRadius: radius.card,
              }}>
                <Animated.View entering={FadeIn.duration(200)}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger }} />
                </Animated.View>
                <Text style={{ color: colors.text, fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600' }}>
                  {Math.floor(recordSec / 60)}:{String(recordSec % 60).padStart(2, '0')}
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, flex: 1 }} numberOfLines={1}>
                  {ttx("Recording voice message…")}
                </Text>
              </View>
              <AnimatedPressable
                onPress={() => void finishVoiceRecording(true)}
                scaleValue={0.9}
                haptic="medium"
                accessibilityRole="button"
                accessibilityLabel={ttx("Send voice message")}
                style={{
                  width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: colors.accent,
                }}
              >
                <PaperPlaneTilt color={colors.onAccent} size={18} weight="fill" />
              </AnimatedPressable>
            </>
          ) : (
            <>
              {/* Image picker (Plus button) */}
              {!editingMessage && (
                <Pressable
                  onPress={() => setAttachmentMenuOpen(open => !open)}
                  disabled={imageUploading}
                  accessibilityRole="button"
                  style={{
                    width: 36, height: 36, borderRadius: 18,
                    backgroundColor: colors.accent,
                    alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  {imageUploading
                    ? <ActivityIndicator size="small" color={colors.onAccent} />
                    : <Plus color={colors.onAccent} size={18} weight={attachmentMenuOpen ? 'fill' : 'bold'} />
                  }
                </Pressable>
              )}

              {/* Text Input Pill */}
              <View style={{
                flex: 1, minHeight: 40,
                flexDirection: 'row', alignItems: 'center',
                paddingHorizontal: 16, paddingVertical: 8,
                backgroundColor: colors.inputBg,
                borderRadius: 20,
              }}>
                <RNTextInput
                  ref={inputRef}
                  style={{ flex: 1, color: colors.text, fontSize: 15, maxHeight: 120, paddingTop: 0, paddingBottom: 0 }}
                  placeholder={editingMessage ? 'Edit message…' : 'Aa'}
                  placeholderTextColor={colors.textMuted}
                  value={text}
                  onChangeText={handleTextChange}
                  onFocus={() => { setComposerFocused(true); rememberNearBottom(); }}
                  // Back closes the keyboard without un-focusing the box, so tapping it again
                  // does not call onFocus. The touch is the one moment that is always before
                  // the keyboard moves the list, so where the reader is gets read here too.
                  onTouchStart={rememberNearBottom}
                  onBlur={() => setComposerFocused(false)}
                  multiline
                  maxLength={2000}
                />
                <Smiley color={colors.textMuted} size={22} weight="bold" style={{ marginLeft: 8 }} />
              </View>

              {/* Empty composer in a remote thread → Camera & Mic; else send. */}
              {!canSend && remote && !editingMessage ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginLeft: 4 }}>
                  <AnimatedPressable onPress={() => void handleTakePhoto()} scaleValue={0.9} style={{ alignItems: 'center', justifyContent: 'center' }}>
                    <Camera color={colors.textSecondary} size={ICON_SIZE.lg} weight="bold" />
                  </AnimatedPressable>
                  <Animated.View key="mic" entering={ZoomIn.springify().damping(14).stiffness(220)}>
                    <AnimatedPressable
                      onPress={() => void startVoiceRecording()}
                      scaleValue={0.9}
                      haptic="medium"
                      style={{ alignItems: 'center', justifyContent: 'center' }}
                      accessibilityLabel={ttx("Record voice message")}
                    >
                      <Microphone color={colors.textSecondary} size={ICON_SIZE.lg} weight="bold" />
                    </AnimatedPressable>
                  </Animated.View>
                </View>
              ) : (
                <Animated.View key="send" entering={ZoomIn.springify().damping(14).stiffness(220)}>
                  <AnimatedPressable
                    onPress={handleSend}
                    disabled={!canSend}
                    scaleValue={0.9}
                    haptic="medium"
                    accessibilityRole="button"
                    accessibilityLabel={editingMessage ? 'Save edit' : 'Send message'}
                    style={{
                      width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
                      backgroundColor: canSend ? (editingMessage ? colors.success ?? colors.accent : colors.accent) : colors.surfaceHover,
                    }}
                  >
                    {editingMessage
                      ? <PencilSimple color={colors.onAccent} size={ICON_SIZE.sm} weight="fill" />
                      : <PaperPlaneTilt color={colors.onAccent} size={ICON_SIZE.sm} weight="fill" />
                    }
                  </AnimatedPressable>
                </Animated.View>
              )}
            </>
          )}
        </View>

      </KeyboardAvoidingView>

      <Modal
        visible={!!imagePreviewUrl}
        transparent
        animationType="fade"
        onRequestClose={() => setImagePreviewUrl(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.94)' }}>
          <View style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingHorizontal: 16,
            paddingTop: Math.max(insets.top, 40) + 10,
            paddingBottom: 10,
            zIndex: 10,
          }}>
            <Pressable
              onPress={() => setImagePreviewUrl(null)}
                accessibilityRole="button"
                accessibilityLabel={ttx("Close image preview")}
                style={({ pressed }) => ({
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(255,255,255,0.12)',
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <X color={ON_MEDIA} size={ICON_SIZE.md} weight="bold" />
              </Pressable>
            </View>
            {imagePreviewUrl ? (
              <Image
                source={{ uri: imagePreviewUrl }}
                style={{ flex: 1, width: '100%' }}
                contentFit="contain"
                transition={120}
              />
            ) : null}
        </View>
      </Modal>

      {/* Message action sheet */}
      <MessageActionSheet
        visible={actionSheetVisible}
        message={activeMessage}
        isOwn={remote ? activeMessage?.senderId === myId : activeMessage?.senderId === 'me'}
        myUserId={myId}
        isPinned={pinnedMessage?.id === activeMessage?.id}
        onClose={() => setActionSheetVisible(false)}
        onCopy={handleCopy}
        onDelete={handleDelete}
        onReact={handleReact}
        onReply={handleReply}
        onEdit={handleEdit}
        onPin={handlePin}
        onForward={() => { if (activeMessage) setForwardTarget(activeMessage); }}
        onTranslate={() => { if (activeMessage) void handleTranslate(activeMessage); }}
        onSmartReply={() => void generateSmartReply('draft')}
        onSave={handleToggleSave}
        isSaved={!!activeMessage && savedIdSet.has(activeMessage.id)}
        onSelect={() => { if (activeMessage) enterSelection(activeMessage.id); }}
        onReport={() => {
          if (activeMessage) router.push({ pathname: '/report', params: { targetType: 'message', targetId: activeMessage.id, targetName: 'message' } });
        }}
      />

      {effect && <MessageEffect kind={effect} onDone={() => setEffect(null)} />}

      {selectionMode && (
        <Animated.View
          entering={FadeIn.duration(150)}
          exiting={FadeOut.duration(120)}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 30 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 18, paddingTop: 14, paddingBottom: insets.bottom + 14, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
            <Pressable onPress={exitSelection} hitSlop={8} accessibilityLabel={ttx("Cancel selection")}><X color={colors.text} size={22} /></Pressable>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: '800', flex: 1 }}>
              {selectedIds.length} {ttx("selected")}
            </Text>
            <Pressable onPress={bulkCopy} disabled={!selectedIds.length} hitSlop={8} accessibilityLabel={ttx("Copy selected")}>
              <Copy color={selectedIds.length ? colors.accent : colors.textMuted} size={22} />
            </Pressable>
            <Pressable onPress={bulkDelete} disabled={!selectedIds.length} hitSlop={8} accessibilityLabel={ttx("Delete selected")}>
              <Trash color={selectedIds.length ? colors.danger : colors.textMuted} size={22} />
            </Pressable>
          </View>
        </Animated.View>
      )}

      <StickerSheet visible={stickerOpen} onSelect={sendSticker} onClose={() => setStickerOpen(false)} />

      {/* Chat wallpaper picker */}
      <Modal visible={showWallpaper} transparent animationType="none" onRequestClose={() => setShowWallpaper(false)}>
        <Animated.View entering={reduceAnimations ? undefined : FadeIn.duration(180)} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
          <Pressable style={{ flex: 1 }} onPress={() => setShowWallpaper(false)} />
        </Animated.View>
        <Animated.View
          entering={reduceAnimations ? undefined : SlideInDown.duration(220)}
          exiting={reduceAnimations ? undefined : SlideOutDown.duration(160)}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
        >
          <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 14, paddingBottom: insets.bottom + 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, marginBottom: 14 }}>
              <PaintBrush color={colors.accent} size={ICON_SIZE.sm} weight="bold" />
              <Text style={{ color: colors.text, fontSize: fontSizes.body, ...font.displayBlack, marginLeft: 7, flex: 1 }}>{ttx("Chat wallpaper")}</Text>
              <Pressable onPress={() => setShowWallpaper(false)} hitSlop={10}><X color={colors.textMuted} size={ICON_SIZE.md} /></Pressable>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 16 }}>
              {WALLPAPERS.map(w => {
                const selected = wallpaperId === w.id;
                return (
                  <Pressable
                    key={w.id}
                    onPress={() => applyWallpaper(w.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Wallpaper ${w.id}`}
                    style={{ width: 64, height: 92, borderRadius: 16, overflow: 'hidden', borderWidth: 2, borderColor: selected ? colors.accent : colors.border, backgroundColor: colors.bg }}
                  >
                    {w.tint ? (
                      <LinearGradient colors={[`${w.tint}55`, `${w.tint}18`, colors.bg]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
                    ) : null}
                    {selected && (
                      <View style={{ position: 'absolute', top: 5, right: 5, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                        <Check color={colors.onAccent} size={11} weight="bold" />
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Animated.View>
      </Modal>

      {/* Saved messages */}
      <Modal visible={showSaved} transparent animationType="none" onRequestClose={() => setShowSaved(false)}>
        <Animated.View entering={reduceAnimations ? undefined : FadeIn.duration(180)} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
          <Pressable style={{ flex: 1 }} onPress={() => setShowSaved(false)} />
        </Animated.View>
        <Animated.View
          entering={reduceAnimations ? undefined : SlideInDown.duration(220)}
          exiting={reduceAnimations ? undefined : SlideOutDown.duration(160)}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
        >
          <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 14, paddingBottom: insets.bottom + 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, maxHeight: '70%' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, marginBottom: 10 }}>
              <BookmarkSimple color={colors.accent} size={ICON_SIZE.sm} weight="fill" />
              <Text style={{ color: colors.text, fontSize: fontSizes.body, ...font.displayBlack, marginLeft: 7, flex: 1 }}>{ttx("Saved messages")}</Text>
              <Pressable onPress={() => setShowSaved(false)} hitSlop={10}><X color={colors.textMuted} size={ICON_SIZE.md} /></Pressable>
            </View>
            <FlashList 
              data={conversationSaved}
              keyExtractor={s => s.id}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8 }}
              showsVerticalScrollIndicator={false}
              renderItem={({ item }) => (
                <View style={{ paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', marginBottom: 3 }}>{item.fromName}</Text>
                    <Text style={{ color: colors.text, fontSize: fontSizes.label, lineHeight: 20 }}>{item.content}</Text>
                  </View>
                  <Pressable
                    onPress={() => setSavedMsgs(prev => { const next = prev.filter(s => s.id !== item.id); persistSet('chat:savedMessages', next); return next; })}
                    hitSlop={8}
                  >
                    <BookmarkSimple color={colors.accent} size={18} weight="fill" />
                  </Pressable>
                </View>
              )}
            />
          </View>
        </Animated.View>
      </Modal>


      {/* Catch-me-up summary */}
      <Modal visible={catchup !== null} transparent animationType="none" onRequestClose={() => setCatchup(null)}>
        <Animated.View entering={reduceAnimations ? undefined : FadeIn.duration(180)} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
          <Pressable style={{ flex: 1 }} onPress={() => setCatchup(null)} />
        </Animated.View>
        <Animated.View
          entering={reduceAnimations ? undefined : SlideInDown.duration(220)}
          exiting={reduceAnimations ? undefined : SlideOutDown.duration(160)}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) + 12 }}
        >
          <View style={{ borderRadius: 22, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: `${colors.accent}44`, padding: 20 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Waveform color={colors.accent} size={18} weight="fill" />
              <Text style={{ color: colors.text, fontSize: 17, ...font.displayBlack }}>{ttx("Caught up")}</Text>
              <View style={{ flex: 1 }} />
              <Pressable onPress={() => setCatchup(null)} hitSlop={10}><X color={colors.textMuted} size={ICON_SIZE.md} /></Pressable>
            </View>
            {catchupLoading && !catchup ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.label }}>{ttx("Reading your unread messages…")}</Text>
              </View>
            ) : (
              <Text style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 23 }}>{catchup}</Text>
            )}
          </View>
        </Animated.View>
      </Modal>

      <ForwardSheet
        visible={!!forwardTarget}
        currentConversationId={id}
        onClose={() => setForwardTarget(null)}
        onSelect={(recipientId, displayName) => {
          if (!forwardTarget) return;
          forwardMessage.mutate(
            { messageId: forwardTarget.id, recipientId },
            {
              onSuccess: () => showToast(`Forwarded to ${displayName}`, 'CheckCircle'),
              onError: e => showToast(isRecipientNotReady(e) ? ttx(RECIPIENT_NOT_READY_MESSAGE) : e instanceof Error ? e.message : 'Forward failed', 'Error'),
            },
          );
        }}
      />

      <Modal visible={capsuleModalOpen} transparent animationType="slide">
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 24, padding: 24, shadowColor: SHADOW, shadowOpacity: 0.2, shadowRadius: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 16 }}>
              <Hourglass color={colors.accent} size={ICON_SIZE.lg} weight="bold" />
              <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800' }}>{ttx('Time Capsule')}</Text>
            </View>
            <Text style={{ color: colors.textSecondary, fontSize: fontSizes.label, textAlign: 'center', marginBottom: 20 }}>
              {ttx('Write a message that will remain locked until the future date you choose.')}
            </Text>
            
            <RNTextInput
              style={{ backgroundColor: colors.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)', color: colors.text, padding: 16, borderRadius: 16, fontSize: fontSizes.body, minHeight: 100, marginBottom: 20 }}
              placeholder="What do you want to say to the future?"
              placeholderTextColor={colors.textMuted}
              multiline
              value={capsuleText}
              onChangeText={setCapsuleText}
            />

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 24 }}>
              {[1, 7, 30, 365].map(days => (
                <Pressable
                  key={days}
                  onPress={() => setCapsuleDurationDays(days)}
                  style={{
                    paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12,
                    backgroundColor: capsuleDurationDays === days ? colors.accent : colors.surfaceHover
                  }}
                >
                  <Text style={{ color: capsuleDurationDays === days ? colors.onAccent : colors.text, fontWeight: '700', fontSize: fontSizes.small }}>
                    {days === 1 ? '1 day' : days === 7 ? '1 week' : days === 30 ? '1 month' : '1 year'}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Pressable style={{ flex: 1, padding: 14, borderRadius: 16, backgroundColor: colors.surfaceHover, alignItems: 'center' }} onPress={() => setCapsuleModalOpen(false)}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{ttx('Cancel')}</Text>
              </Pressable>
              <Pressable 
                style={{ flex: 1, padding: 14, borderRadius: 16, backgroundColor: colors.accent, alignItems: 'center', opacity: capsuleText.trim() ? 1 : 0.5 }}
                onPress={async () => {
                  if (!capsuleText.trim()) return;
                  const unlockDate = new Date();
                  unlockDate.setDate(unlockDate.getDate() + capsuleDurationDays);
                  const payload = { type: 'capsule', text: capsuleText.trim(), unlockAt: unlockDate.toISOString() };
                  const content = JSON.stringify(payload);
                  // Sent through the same path as every other message.
                  // This used to POST to https://api.echocorp.dev/v1/dms/send:
                  // a domain Echo does not own and which does not resolve, with no
                  // auth header and the capsule's plaintext in the body. It could
                  // never have delivered, and had that domain ever been registered
                  // it would have received private messages.
                  try {
                    await sendRemote.mutateAsync({ content, clientId: claimClientId(content) });
                    setCapsuleModalOpen(false);
                    setCapsuleText('');
                  } catch {
                    Alert.alert('Error', 'Failed to send Time Capsule');
                  }
                }}
              >
                <Text style={{ color: colors.onAccent, fontWeight: '700', fontSize: 15 }}>{ttx('Seal & Send')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// Messages come from TanStack Query and the realtime channels in
// hooks/queries/useDMs. This used to be wrapped in a WatermelonDB observable
// whose result the view never read, fed by a poll that stored every DM on the
// device a second time.
export const DMView = DMViewInner;
