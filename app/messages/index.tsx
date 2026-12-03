import React, { useEffect, useState } from 'react';
import { openRoute } from '../../lib/routing/openRoute';
import { ICON_SIZE } from '../../lib/ui/icons';
import { StyleSheet, View, Text, Alert, Pressable, Modal, TextInput, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import { LinearGradient } from 'expo-linear-gradient';
import {
  PencilSimple, Envelope, SealCheck, BellSlash, Archive,
  CaretDown, CaretRight, Users, X, MagnifyingGlass, Check, PushPin,
  ChatCircleText, Lightning, Camera, LinkSimple, Microphone, LockSimple, SpotifyLogo,
} from 'phosphor-react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Swipeable } from 'react-native-gesture-handler';
import { persistGet, persistSet } from '../../store/persist';
import { EmptyState } from '../../components/common/EmptyState';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { DMView } from './[id]';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { Button } from '../../components/ui/Button';
import { Avatar } from '../../components/ui/Avatar';
import { useAppStore } from '../../store/useAppStore';
import { useTheme, usePresenceUpdates } from '../../lib/ui/theme';
import { Conversation } from '../../types';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { useCreateGroupConversation, useRemoteConversations, useSetDMPref, useStartRemoteConversation } from '../../hooks/queries/useDMs';
import { usePresence } from '../../lib/social/presence';
import { ConversationSkeleton } from '../../components/ui/Skeleton';
import { RemoteConversation, searchRemoteUsers, UserSearchHit, fetchNetworkAuras, publishAura, SEALED_PREVIEW } from '../../lib/supabaseEchoApi';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { safeBack } from '../../lib/routing/safeBack';
import { ttx } from '../../lib/i18n/i18n';
import { MusicPickerModal, Song } from '../../components/ui/MusicPicker';
import { MusicSticker } from '../../components/feed/MusicSticker';
import { SPOTIFY_GREEN, songLine } from '../../lib/media/spotifyLink';
import { ChatDetailsSidebar } from '../../components/chat/ChatDetailsSidebar';
import { BackButton } from '../../components/ui/BackButton';
import { WARM, ON_MEDIA, ON_STATUS, SHADOW } from '../../lib/ui/fixedColors';

function getTimeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

type InboxConversation = Conversation & {
  /** text, image, voice, link or echo: decides the icon in the preview line. */
  lastKind?: string | null;
  muted?: boolean;
  archived?: boolean;
  markedUnread?: boolean;
  isGroup?: boolean;
  memberCount?: number;
};

type InboxFilter = 'all' | 'unread' | 'people' | 'groups' | 'pinned';

/**
 * One line: an icon for what the last message was, then its text. It used to
 * be a label, a "·", the message and a second line holding the same icon, so a
 * photo read "Photo · 📷 Photo" with a camera under it.
 */
function previewLine(conversation: InboxConversation): { text: string; kind: 'image' | 'voice' | 'link' | 'sealed' | null } {
  const text = conversation.lastMessage || (conversation.isGroup ? `${conversation.memberCount ?? 1} members` : `@${conversation.username}`);
  const k = conversation.lastKind;
  const kind = k === 'image' ? 'image' : k === 'voice' ? 'voice' : k === 'link' ? 'link'
    : conversation.lastMessage === SEALED_PREVIEW ? 'sealed' : null;
  return { text, kind };
}

/**
 * People search for starting a conversation. 'group' picks several people and names the group;
 * 'direct' opens a one-to-one chat with the first person tapped. The header's new-message
 * pencil used to send people to the Explore tab instead (Android UI walk, 2026-12-03).
 */
function CreateGroupModal({
  visible,
  onClose,
  onCreated,
  mode = 'group',
}: {
  visible: boolean;
  onClose: () => void;
  onCreated: (conversationId: string) => void;
  mode?: 'group' | 'direct';
}) {
  const { colors, radius, fontSizes, font } = useTheme();
  const createGroup = useCreateGroupConversation();
  const startDirect = useStartRemoteConversation();
  const direct = mode === 'direct';
  // People search includes the signed-in user. In a group that is harmless; for a direct chat
  // the server refuses ("Cannot message yourself"), so tapping your own row could only fail.
  const meUserId = useAppStore(s => s.userId);
  const [title, setTitle] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<UserSearchHit[]>([]);
  const [selected, setSelected] = useState<UserSearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const rows = await searchRemoteUsers(query, 12);
        setHits(rows);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [query, visible]);

  useEffect(() => {
    if (!visible) {
      setTitle('');
      setQuery('');
      setSelected([]);
      setHits([]);
    }
  }, [visible]);

  const openDirect = (user: UserSearchHit) => {
    if (startDirect.isPending) return;
    startDirect.mutate(user.id, {
      onSuccess: conversationId => {
        onClose();
        onCreated(conversationId);
      },
      onError: () => Alert.alert(ttx('Could not open messages'), ttx('Try again.')),
    });
  };

  const toggle = (user: UserSearchHit) => {
    if (direct) { openDirect(user); return; }
    setSelected(prev => prev.some(item => item.id === user.id)
      ? prev.filter(item => item.id !== user.id)
      : [...prev, user].slice(0, 31));
  };

  const submit = () => {
    if (selected.length < 1) {
      Alert.alert('Choose people', 'Pick at least one person for the group.');
      return;
    }
    createGroup.mutate(
      { title: title.trim() || selected.map(u => u.display_name || u.username).slice(0, 3).join(', '), memberIds: selected.map(u => u.id) },
      {
        onSuccess: conversationId => {
          onClose();
          onCreated(conversationId);
        },
        onError: error => Alert.alert('Could not create group', error instanceof Error ? error.message : 'Try again.'),
      },
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={ttx('Close')}>
            <X color={colors.text} size={22} />
          </Pressable>
          <Text style={{ flex: 1, textAlign: 'center', color: colors.text, fontSize: fontSizes.title, ...font.displayBlack }}>
            {direct ? ttx('New message') : ttx("New Group")}
          </Text>
          {direct ? (
            // Keeps the title centred; a direct chat opens on the first tap, so there is nothing to confirm.
            <View style={{ width: 22, alignItems: 'flex-end' }}>
              {startDirect.isPending ? <ActivityIndicator color={colors.accent} /> : null}
            </View>
          ) : (
            <Pressable
              onPress={submit}
              disabled={createGroup.isPending}
              style={{ opacity: selected.length ? 1 : 0.45 }}
            >
              {createGroup.isPending
                ? <ActivityIndicator color={colors.accent} />
                : <Text style={{ color: colors.accent, fontSize: 15, fontWeight: '800' }}>{ttx("Create")}</Text>}
            </Pressable>
          )}
        </View>

        <View style={{ padding: 16, gap: 12 }}>
          {direct ? null : (
            <View style={{ padding: 12, borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', marginBottom: 8 }}>{ttx("Group name")}</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder={ttx("Weekend builders, design crew...")}
                placeholderTextColor={colors.textMuted}
                style={{ color: colors.text, fontSize: fontSizes.body, paddingVertical: 4 }}
              />
            </View>
          )}

          <View style={{ padding: 12, borderRadius: radius.card, backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.inputBorder, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.sm} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={ttx("Search people")}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ flex: 1, color: colors.text, fontSize: fontSizes.body }}
            />
            {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          </View>

          {selected.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {selected.map(user => (
                <Pressable
                  key={user.id}
                  onPress={() => toggle(user)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.full, backgroundColor: colors.accentMuted }}
                >
                  <Text style={{ color: colors.accent, fontSize: fontSizes.meta, fontWeight: '800' }}>
                    {user.display_name || user.username}
                  </Text>
                  <X color={colors.accent} size={ICON_SIZE.xs} weight="bold" />
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>

        <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
          {(direct ? hits.filter(user => user.id !== meUserId) : hits).map(user => {
            const active = selected.some(item => item.id === user.id);
            return (
              <Pressable
                key={user.id}
                onPress={() => toggle(user)}
                accessibilityRole="button"
                accessibilityLabel={direct
                  ? `${ttx('Message')} ${user.display_name || user.username}`
                  : user.display_name || user.username}
                accessibilityState={direct ? undefined : { selected: active }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 16,
                  paddingVertical: 12,
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Avatar
                  name={user.display_name || user.username}
                  color={user.avatar_color}
                  url={user.avatar_url}
                  size={42}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>
                    {user.display_name || user.username}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }} numberOfLines={1}>@{user.username}</Text>
                </View>
                {direct ? null : (
                  <View style={{
                    width: 26,
                    height: 26,
                    borderRadius: 13,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: active ? colors.accent : colors.surface,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: active ? colors.accent : colors.border,
                  }}>
                    {active ? <Check color={colors.onAccent} size={ICON_SIZE.sm} weight="bold" /> : null}
                  </View>
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function ConversationCard({ conversation, index, pinned, onPress, onLongPress }: {
  conversation: InboxConversation; index: number; pinned?: boolean; onPress: () => void; onLongPress?: () => void;
}) {
  const { colors, fontSizes, showAvatars, isUserOnline } = useTheme();
  usePresenceUpdates(); // re-render this row when its contact comes or goes online
  const online = !conversation.isGroup && isUserOnline(conversation.userId);
  const showUnread = (conversation.unreadCount > 0 || !!conversation.markedUnread) && !conversation.muted;
  const line = previewLine(conversation);
  const draft = persistGet<string>('chat:draft:' + conversation.id, '').trim();
  const preview = draft ? `Draft · ${draft}` : line.text;
  const iconColor = colors.textMuted;
  const PreviewIcon = draft ? null
    : line.kind === 'image' ? Camera : line.kind === 'voice' ? Microphone
    : line.kind === 'link' ? LinkSimple : line.kind === 'sealed' ? LockSimple : null;

  return (
    <Animated.View>
      <AnimatedPressable
        onPress={onPress}
        onLongPress={onLongPress}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          marginHorizontal: 16,
          marginVertical: 4,
          padding: 14,
          borderRadius: 20,
          backgroundColor: colors.surface,
        }}
        scaleValue={0.98}
        haptic="light"
      >
        {showAvatars && (
          <View style={{ marginRight: 14 }}>
            <Avatar
              name={conversation.displayName}
              color={conversation.avatarColor}
              url={conversation.isGroup ? undefined : conversation.avatarUrl}
              size={50}
              online={online}
            >
              {conversation.isGroup ? <Users color={ON_MEDIA} size={ICON_SIZE.md} weight="fill" /> : undefined}
            </Avatar>
          </View>
        )}

        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{
              flexShrink: 1,
              fontWeight: showUnread ? '800' : '700',
              fontSize: fontSizes.body,
              color: colors.text,
            }} numberOfLines={1}>
              {conversation.displayName}
            </Text>
            {conversation.isVerified && <SealCheck color={colors.accent} size={ICON_SIZE.xs} weight="fill" />}
            {conversation.muted && <BellSlash color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" />}
            {conversation.isGroup && <Users color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" />}
            {pinned && <PushPin color={colors.accent} size={ICON_SIZE.xs} weight="fill" />}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
            {PreviewIcon ? <PreviewIcon color={iconColor} size={ICON_SIZE.xs} weight="bold" /> : null}
            <Text
              style={{
                flexShrink: 1,
                fontSize: fontSizes.small,
                color: draft ? colors.accent : showUnread ? colors.textSecondary : colors.textMuted,
                fontWeight: draft || showUnread ? '700' : '400',
              }}
              numberOfLines={1}
            >
              {preview}
            </Text>
          </View>
        </View>

        <View style={{ alignItems: 'flex-end', marginLeft: 8, gap: 8 }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>
            {getTimeAgo(conversation.lastMessageAt)}
          </Text>
          {showUnread && (
            <View style={{ minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent }}>
              <Text style={{ color: colors.onAccent, fontSize: fontSizes.caption, fontWeight: '800' }}>{conversation.unreadCount > 9 ? '9+' : conversation.unreadCount > 0 ? conversation.unreadCount : ''}</Text>
            </View>
          )}
        </View>
      </AnimatedPressable>
    </Animated.View>
  );
}

function InboxHero({
  total,
  unread,
  groups,
  pinned,
  onNewGroup,
  onFindPeople,
}: {
  total: number;
  unread: number;
  groups: number;
  pinned: number;
  onNewGroup: () => void;
  onFindPeople: () => void;
}) {
  const { colors, font, fontSizes } = useTheme();
  const stats = [
    { label: 'Unread', value: unread },
    { label: 'Groups', value: groups },
    { label: 'Pinned', value: pinned },
  ];
  return (
    <View style={{ marginHorizontal: 16, marginTop: 14, marginBottom: 10, borderRadius: 28, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
      <LinearGradient
        colors={[`${colors.accent}4A`, `${colors.accent}16`, 'transparent']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={{ padding: 18, gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 14 }}>
          <View style={{ width: 52, height: 52, borderRadius: 19, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
            <ChatCircleText color={colors.onAccent} size={ICON_SIZE.xl} weight="fill" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: colors.text, fontSize: 26, lineHeight: 31, ...font.displayBlack, letterSpacing: -0.4 }}>
              {total ? 'Pick up where you left off.' : 'Start a conversation.'}
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, lineHeight: 19, marginTop: 6 }}>
              {total === 0
                ? 'Message anyone on Echo, or start a group.'
                : unread > 0
                  ? `${unread} unread message${unread === 1 ? '' : 's'} waiting across ${total} chat${total === 1 ? '' : 's'}.`
                  : `You're all caught up across ${total} conversation${total === 1 ? '' : 's'}.`}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          {stats.map(stat => (
            <View key={stat.label} style={{ flex: 1, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 10, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.72)', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
              <Text style={{ color: colors.text, fontSize: 18, fontWeight: '900', fontVariant: ['tabular-nums'] }}>{stat.value}</Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', marginTop: 2 }}>{stat.label}</Text>
            </View>
          ))}
        </View>

        {/* Wrapper Views own the flex sizing + pill styling; the Pressables
            stay bare — NativeWind's cssInterop otherwise drops the box/layout
            off a touchable's own style and the buttons collapse. */}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label={ttx("New chat")} onPress={onFindPeople} leftIcon={PencilSimple} fullWidth style={{ flex: 1 }} />
          <Button label={ttx("New group")} onPress={onNewGroup} variant="secondary" leftIcon={Users} fullWidth style={{ flex: 1 }} />
        </View>
      </View>
    </View>
  );
}

function InboxToolbar({
  query,
  onQueryChange,
  filter,
  onFilterChange,
  counts,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  filter: InboxFilter;
  onFilterChange: (value: InboxFilter) => void;
  counts: Record<InboxFilter, number>;
}) {
  const { colors, fontSizes, radius } = useTheme();
  const filters: { key: InboxFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'people', label: 'Personal' },
    { key: 'groups', label: 'Group' },
  ];
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 16 }}>
      {/* Search Bar - Pill Shaped */}
      <View style={{
        height: 40,
        borderRadius: 20,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: colors.inputBg,
      }}>
        <MagnifyingGlass color={colors.textMuted} size={18} weight="bold" />
        <TextInput
          value={query}
          onChangeText={onQueryChange}
          placeholder="Search"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={{ flex: 1, color: colors.text, fontSize: fontSizes.body, paddingVertical: 0 }}
        />
        {query.trim() ? (
          <Pressable onPress={() => onQueryChange('')} hitSlop={8}>
            <X color={colors.textMuted} size={ICON_SIZE.sm} />
          </Pressable>
        ) : null}
      </View>

      {/* Filter Chips */}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {filters.map(item => {
          const active = filter === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => onFilterChange(item.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => ({
                paddingHorizontal: 16,
                paddingVertical: 8,
                borderRadius: radius.xl,
                backgroundColor: active ? colors.accent : 'transparent',
                borderWidth: active ? 0 : 1,
                borderColor: active ? 'transparent' : colors.textMuted,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text
                style={{
                  color: active ? colors.onAccent : colors.textMuted,
                  fontSize: fontSizes.label,
                  fontWeight: '600',
                }}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function StatusAvatar({ name, color, url, isMe, aura, onPress }: any) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <Pressable onPress={onPress} style={{ alignItems: 'center', marginHorizontal: 8, marginTop: 16, position: 'relative' }}>
      {aura ? (
        <Animated.View entering={FadeIn} style={{
          position: 'absolute', top: -28, zIndex: 10,
          backgroundColor: colors.isDark ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.85)',
          paddingHorizontal: 10, paddingVertical: 5,
          borderRadius: 16, borderWidth: 1, borderColor: colors.glassBorder,
          shadowColor: SHADOW, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 10,
        }}>
          <Text style={{ fontSize: fontSizes.caption, color: colors.text, fontWeight: '700' }} numberOfLines={1}>{aura.text_content || 'Voice Note'}</Text>
        </Animated.View>
      ) : null}
      <View style={{
        padding: 3, borderRadius: radius.full,
        borderWidth: 2, borderColor: aura ? colors.accent : 'transparent',
      }}>
        <Avatar name={name} color={color} url={url} size={64} />
        {isMe && !aura ? (
          <View style={{
            position: 'absolute', bottom: 0, right: 0,
            backgroundColor: colors.accent, borderRadius: 14, width: 28, height: 28,
            alignItems: 'center', justifyContent: 'center',
            borderWidth: 2, borderColor: colors.bg,
          }}>
            <Text style={{ color: colors.onAccent, fontSize: 18, lineHeight: 20, fontWeight: 'bold' }}>+</Text>
          </View>
        ) : null}
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.meta, marginTop: 6, fontWeight: '600' }}>
        {isMe ? 'Your Aura' : name.split(' ')[0]}
      </Text>
    </Pressable>
  );
}

export function AurasRow() {
  const { colors, radius, fontSizes, font } = useTheme();
  const remote = isSupabaseRemote();
  const qc = useQueryClient();
  
  const { data: networkAuras } = useQuery({
    queryKey: ['network-auras'],
    queryFn: fetchNetworkAuras,
    enabled: remote,
    staleTime: 60_000,
  });

  const publishMutation = useMutation({
    mutationFn: publishAura,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['network-auras'] });
    }
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [auraText, setAuraText] = useState('');
  const [viewingAura, setViewingAura] = useState<any>(null);
  const [musicPickerOpen, setMusicPickerOpen] = useState(false);
  const [selectedMusic, setSelectedMusic] = useState<Song | null>(null);
  const [expiresInHours, setExpiresInHours] = useState(24);

  const meUserId = useAppStore(s => s.userId);
  const myProfile = useAppStore(s => s);
  
  const allAuras = networkAuras || [];
  const myAuraObj = allAuras.find(a => a.user_id === meUserId);
  const othersAuras = allAuras.filter(a => a.user_id !== meUserId);

  // Fallback to local state if not remote
  const [localMyAura, setLocalMyAura] = useState<any>(null);
  
  const handlePublish = () => {
    const payload = {
      text_content: auraText || undefined,
      music_title: selectedMusic?.title,
      music_artist: selectedMusic?.artist,
      music_url: selectedMusic?.url,
      expires_in_hours: expiresInHours,
    };
    if (remote) {
      publishMutation.mutate(payload);
    } else {
      setLocalMyAura(payload);
    }
    setModalOpen(false);
    setAuraText('');
    setSelectedMusic(null);
  };

  return (
    // On the page, not on a grey band of its own with hard edges above and below.
    <View style={{ paddingVertical: 4 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 16, paddingBottom: 8 }}>
        {/* Your own name and photo. It was passed the literal name "Me", so the
            circle showed an "M" and never your picture. */}
        <StatusAvatar
          name={myProfile?.displayName || myProfile?.username || 'Me'}
          color={myProfile?.avatarColor || colors.accent}
          url={myProfile?.profilePhotoVisible ? myProfile?.avatarUrl || undefined : undefined}
          isMe
          aura={remote ? myAuraObj : localMyAura}
          onPress={() => setModalOpen(true)}
        />
        {othersAuras.map((a) => (
          <StatusAvatar key={a.user_id} name={a.name} color={a.color} url={a.avatar_url ?? undefined} aura={a} onPress={() => setViewingAura(a)} />
        ))}
        {!remote && (
          <>
            <StatusAvatar key="m1" name="Akash" color={colors.accent} aura={{ text_content: 'Deep work' }} onPress={() => setViewingAura({ name: 'Akash', color: WARM.terracotta, aura: { text_content: 'Deep work 🎧' } })} />
            <StatusAvatar key="m2" name="Elena" color={colors.textMuted} aura={{ text_content: 'At the gym' }} onPress={() => setViewingAura({ name: 'Elena', color: WARM.olive, aura: { text_content: 'At the gym 💪' } })} />
          </>
        )}
      </ScrollView>

      {/* Viewer Modal */}
      <Modal visible={!!viewingAura} animationType="fade" transparent onRequestClose={() => setViewingAura(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', alignItems: 'center' }} onPress={() => setViewingAura(null)}>
          <View style={{ alignItems: 'center', gap: 16 }}>
            <Avatar name={viewingAura?.name ?? '?'} color={viewingAura?.color} url={viewingAura?.avatar_url ?? undefined} size={100} />
            <Text style={{ color: ON_MEDIA, fontSize: 24, fontWeight: 'bold' }}>{viewingAura?.name}</Text>
            {viewingAura?.text_content || viewingAura?.aura?.text_content ? (
              <View style={{ backgroundColor: 'rgba(255,255,255,0.15)', paddingHorizontal: 24, paddingVertical: 14, borderRadius: 24 }}>
                <Text style={{ color: ON_MEDIA, fontSize: fontSizes.title }}>{viewingAura?.text_content || viewingAura?.aura?.text_content}</Text>
              </View>
            ) : null}
            {viewingAura?.music_title ? (
              // The same song sticker as on posts: cover, Spotify logo, a link to the track.
              <View style={{ width: 320, maxWidth: '90%' }}>
                <MusicSticker title={viewingAura.music_title} artist={viewingAura.music_artist ?? undefined} url={viewingAura.music_url ?? undefined} />
              </View>
            ) : null}
          </View>
        </Pressable>
      </Modal>

      <Modal visible={modalOpen} animationType="fade" transparent onRequestClose={() => setModalOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: colors.surface, borderRadius: radius.card, padding: 20, borderWidth: 1, borderColor: colors.border }}>
            <Text style={{ color: colors.text, fontSize: fontSizes.title, ...font.displayBlack, marginBottom: 16 }}>{ttx('Set your Aura')}</Text>
            <TextInput
              value={auraText}
              onChangeText={setAuraText}
              placeholder="What's your vibe? (e.g. Deep work)"
              placeholderTextColor={colors.textMuted}
              style={{ color: colors.text, fontSize: fontSizes.body, backgroundColor: colors.inputBg, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.inputBorder, marginBottom: 12 }}
            />
            {selectedMusic ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surfaceHover, padding: 10, borderRadius: 8, marginBottom: 12 }}>
                <SpotifyLogo color={SPOTIFY_GREEN} size={16} weight="fill" />
                <Text style={{ color: colors.text, fontSize: fontSizes.small, flex: 1 }} numberOfLines={1}>{songLine(selectedMusic.title, selectedMusic.artist)}</Text>
                <Pressable onPress={() => setSelectedMusic(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel={ttx('Remove music')}>
                  <X color={colors.textMuted} size={ICON_SIZE.sm} />
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setMusicPickerOpen(true)} style={{ alignSelf: 'flex-start', marginBottom: 16 }}>
                <Text style={{ color: colors.accent, fontWeight: '600' }}>{ttx('+ Add Music')}</Text>
              </Pressable>
            )}
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 12 }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>{ttx('Expires in:')}</Text>
              {[8, 12, 24].map(hrs => (
                <Pressable key={hrs} onPress={() => setExpiresInHours(hrs)} style={{ backgroundColor: expiresInHours === hrs ? colors.accent : colors.surfaceHover, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12 }}>
                  <Text style={{ color: expiresInHours === hrs ? colors.onAccent : colors.text, fontSize: fontSizes.small, fontWeight: '600' }}>{hrs}h</Text>
                </Pressable>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Pressable style={{ flex: 1, padding: 14, alignItems: 'center', borderRadius: 12, backgroundColor: colors.surfaceHover }} onPress={() => setModalOpen(false)}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{ttx('Cancel')}</Text>
              </Pressable>
              <Pressable style={{ flex: 1, padding: 14, alignItems: 'center', borderRadius: 12, backgroundColor: colors.accent }} onPress={handlePublish}>
                <Text style={{ color: colors.onAccent, fontWeight: '700' }}>{ttx('Publish')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <MusicPickerModal visible={musicPickerOpen} onClose={() => setMusicPickerOpen(false)} onSelect={(song) => { setSelectedMusic(song); setMusicPickerOpen(false); }} />
    </View>
  );
}

export default function MessagesListScreen() {
  const router = useRouter();
  const { conversations: localConversations } = useAppStore();
  const { colors, fontSizes, radius } = useTheme();
  const remote = isSupabaseRemote();
  const { data: remoteConvs = [], isLoading: remoteLoading } = useRemoteConversations();
  const setPref = useSetDMPref();
  const [showArchived, setShowArchived] = useState(false);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [directModalOpen, setDirectModalOpen] = useState(false);
  // The new-message pencil: pick a person and open the chat. People search is remote-only,
  // so a local-only build still sends people to Explore to find someone.
  const startNewMessage = () => (remote ? setDirectModalOpen(true) : openRoute('/(tabs)/explore'));
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    const v = persistGet<string[]>('chat:pinnedConversations', []);
    return Array.isArray(v) ? v : [];
  });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<InboxFilter>('all');
  // Master-detail: on iPad/Mac (wide) the inbox and the open thread sit side by
  // side; on phone, selecting a conversation pushes the /messages/[id] route.
  const layout = useResponsiveLayout();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const twoPane = layout.width >= 880;
  const threePane = layout.width >= 1100;
  const openConversation = (cid: string) => {
    if (twoPane) setSelectedId(cid);
    else router.push(`/messages/${cid}`);
  };

  // Deep-link support: /messages?newGroup=1 (chat-tab "New group" button)
  const { newGroup } = useLocalSearchParams<{ newGroup?: string }>();
  useEffect(() => {
    if (newGroup === '1') setGroupModalOpen(true);
  }, [newGroup]);

  // Resolve conversations: use remote when available, local only in non-remote mode
  const conversations: InboxConversation[] = remote
    ? remoteConvs.map((rc: RemoteConversation) => ({
        id: rc.id,
        userId: rc.otherUserId ?? rc.id,
        username: rc.isGroup ? 'group' : rc.otherUsername,
        displayName: rc.otherDisplayName,
        avatarColor: rc.otherAvatarColor,
        avatarUrl: rc.otherAvatarUrl ?? undefined,
        isVerified: false,
        lastMessage: rc.lastMessage ?? '',
        lastKind: rc.lastMessageKind,
        lastMessageAt: rc.lastMessageAt ?? new Date().toISOString(),
        unreadCount: rc.unreadCount,
        muted: rc.muted,
        archived: rc.archived,
        markedUnread: rc.markedUnread,
        isGroup: rc.isGroup,
        memberCount: rc.memberCount,
      }))
    : localConversations;
  usePresence(conversations.map(c => (c.isGroup ? null : c.userId)));

  // Pinned conversations live locally (no backend field needed) and always
  // sort to the top, like every top messaging app.
  const isPinned = (id: string) => pinnedIds.includes(id);
  const togglePin = (id: string) => {
    setPinnedIds(prev => {
      const next = prev.includes(id) ? prev.filter(p => p !== id) : [id, ...prev].slice(0, 12);
      persistSet('chat:pinnedConversations', next);
      return next;
    });
  };

  const sorted = [...conversations].sort((a, b) => {
    const pa = isPinned(a.id) ? 1 : 0;
    const pb = isPinned(b.id) ? 1 : 0;
    if (pa !== pb) return pb - pa;
    return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
  });
  const active = sorted.filter(c => !c.archived);
  const archived = sorted.filter(c => c.archived);
  const unreadTotal = active.reduce((sum, c) => sum + (c.muted ? 0 : c.unreadCount), 0);
  const queryText = query.trim().toLowerCase();
  const counts: Record<InboxFilter, number> = {
    all: active.length,
    unread: active.filter(c => c.unreadCount > 0 && !c.muted).length,
    people: active.filter(c => !c.isGroup).length,
    groups: active.filter(c => c.isGroup).length,
    pinned: active.filter(c => isPinned(c.id)).length,
  };
  const filteredActive = active.filter(c => {
    if (filter === 'unread' && !(c.unreadCount > 0 && !c.muted)) return false;
    if (filter === 'people' && c.isGroup) return false;
    if (filter === 'groups' && !c.isGroup) return false;
    if (filter === 'pinned' && !isPinned(c.id)) return false;
    if (!queryText) return true;
    return [
      c.displayName,
      c.username,
      c.lastMessage,
      c.isGroup ? 'group' : 'dm',
    ].filter(Boolean).join(' ').toLowerCase().includes(queryText);
  });

  const openActions = (c: InboxConversation) => {
    if (!remote) return;
    Alert.alert(c.displayName, undefined, [
      {
        text: isPinned(c.id) ? 'Unpin' : 'Pin to top',
        onPress: () => togglePin(c.id),
      },
      {
        text: c.muted ? 'Unmute notifications' : 'Mute notifications',
        onPress: () => setPref.mutate({ conversationId: c.id, patch: { muted: !c.muted } }),
      },
      {
        text: c.archived ? 'Unarchive' : 'Archive',
        onPress: () => setPref.mutate({ conversationId: c.id, patch: { archived: !c.archived } }),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const SwipeAction = ({ icon, label, bg, onPress }: { icon: React.ReactNode; label: string; bg: string; onPress: () => void }) => (
    <Pressable onPress={onPress} style={{ width: 76, alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: bg }}>
      {icon}
      <Text style={{ color: ON_STATUS, fontSize: fontSizes.caption, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );

  const renderCard = (item: InboxConversation, index: number) => (
    <Swipeable
      key={item.id}
      overshootRight={false}
      renderRightActions={() => (
        <View style={{ flexDirection: 'row' }}>
          <SwipeAction
            icon={<PushPin color={colors.onAccent} size={ICON_SIZE.md} weight={isPinned(item.id) ? 'fill' : 'regular'} />}
            label={isPinned(item.id) ? 'Unpin' : 'Pin'}
            bg={colors.accent}
            onPress={() => togglePin(item.id)}
          />
          {remote && (
            <SwipeAction
              icon={<BellSlash color={colors.onAccent} size={ICON_SIZE.md} weight={item.muted ? 'fill' : 'regular'} />}
              label={item.muted ? 'Unmute' : 'Mute'}
              bg={colors.textMuted}
              onPress={() => setPref.mutate({ conversationId: item.id, patch: { muted: !item.muted } })}
            />
          )}
          {remote && (
            <SwipeAction
              icon={<Archive color={ON_STATUS} size={ICON_SIZE.md} weight={item.archived ? 'fill' : 'regular'} />}
              label={item.archived ? 'Restore' : 'Archive'}
              bg={colors.danger}
              onPress={() => setPref.mutate({ conversationId: item.id, patch: { archived: !item.archived } })}
            />
          )}
        </View>
      )}
    >
      <View style={{ backgroundColor: colors.bg }}>
        <ConversationCard
          conversation={item}
          index={index}
          pinned={isPinned(item.id)}
          onPress={() => openConversation(item.id)}
          onLongPress={() => openActions(item)}
        />
      </View>
    </Swipeable>
  );

  if (remote && remoteLoading) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 }, { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
          <BackButton fallback={'/(tabs)/chat'} />
          <View style={{ flex: 1, alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)', padding: 3, borderRadius: radius.full }}>
              <Pressable onPress={() => safeBack('/(tabs)/chat')} style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: radius.full }}>
                <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700' }}>Echo</Text>
              </Pressable>
              <View style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: radius.full, backgroundColor: colors.accent, shadowColor: colors.accent, shadowOpacity: 0.2, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}>
                <Text style={{ color: colors.onAccent, fontSize: fontSizes.small, fontWeight: '700' }}>{ttx('Messages')}</Text>
              </View>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AnimatedPressable style={{ padding: 4 }} onPress={() => setGroupModalOpen(true)} scaleValue={0.88} haptic="light" accessibilityLabel={ttx('New group')}>
              <Users color={colors.accent} size={22} weight="bold" />
            </AnimatedPressable>
            <AnimatedPressable style={{ padding: 4 }} onPress={startNewMessage} scaleValue={0.88} haptic="light" accessibilityLabel={ttx('New message')}>
              <PencilSimple color={colors.accent} size={22} />
            </AnimatedPressable>
          </View>
        </View>
        <View style={{ paddingTop: 4 }}>
          {Array.from({ length: 7 }).map((_, i) => <ConversationSkeleton key={i} />)}
        </View>
      </SafeAreaView>
    );
  }

  const listPane = (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
      }}>
        <BackButton fallback={'/(tabs)/chat'} />
        <View style={{ flex: 1, alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)', padding: 3, borderRadius: radius.full }}>
            <Pressable onPress={() => safeBack('/(tabs)/chat')} style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: radius.full }}>
              <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700' }}>Echo</Text>
            </Pressable>
            <View style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: radius.full, backgroundColor: colors.accent, shadowColor: colors.accent, shadowOpacity: 0.2, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}>
              <Text style={{ color: colors.onAccent, fontSize: fontSizes.small, fontWeight: '700' }}>{ttx('Messages')}</Text>
            </View>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
          {/* 40pt circles; scaleValue takes the press path with no default hitSlop, so add 4pt a side for 48. */}
          <AnimatedPressable onPress={() => setGroupModalOpen(true)} accessibilityLabel={ttx('New group')} hitSlop={4} style={{ width: 40, height: 40, borderRadius: radius.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }} scaleValue={0.88} haptic="light">
            <Users color={colors.accent} size={ICON_SIZE.md} weight="bold" />
          </AnimatedPressable>
          <AnimatedPressable onPress={startNewMessage} accessibilityLabel={ttx('New message')} hitSlop={4} style={{ width: 40, height: 40, borderRadius: radius.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent }} scaleValue={0.88} haptic="light">
            <PencilSimple color={colors.onAccent} size={ICON_SIZE.md} weight="bold" />
          </AnimatedPressable>
        </View>
      </View>

      <FlashList 
        data={filteredActive}
            renderItem={({ item, index }) => renderCard(item, index)}
        keyExtractor={item => item.id}
        ListHeaderComponent={(
          <View>
            <AurasRow />
            <InboxToolbar
              query={query}
              onQueryChange={setQuery}
              filter={filter}
              onFilterChange={setFilter}
              counts={counts}
            />
            {/* No "Recent conversations · 9 shown" heading: the selected chip
                above already names the list, and the count told nobody anything. */}
            <View style={{ height: 6 }} />
          </View>
        )}
        ListEmptyComponent={(
          <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 26 }}>
            <EmptyState
              icon={<Envelope color={colors.accent} size={32} />}
              title={queryText || filter !== 'all' ? 'No matching conversations' : 'No messages yet'}
              subtitle={queryText || filter !== 'all'
                ? 'Try another filter or search term.'
                : 'Start a conversation by visiting someone’s profile and tapping the message button.'}
              actionLabel={queryText || filter !== 'all' ? 'Show all' : 'Find people'}
              onAction={() => {
                if (queryText || filter !== 'all') { setQuery(''); setFilter('all'); }
                else openRoute('/(tabs)/explore');
              }}
            />
          </View>
        )}
        ListFooterComponent={archived.length > 0 ? (
            <View>
              <Pressable
                onPress={() => setShowArchived(v => !v)}
                accessibilityRole="button"
                accessibilityLabel={showArchived ? 'Hide archived conversations' : 'Show archived conversations'}
              >
                <View style={{
                  flexDirection: 'row', alignItems: 'center', gap: 8,
                  paddingHorizontal: 16, paddingVertical: 14,
                  borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
                }}>
                  <Archive color={colors.textMuted} size={ICON_SIZE.sm} />
                  <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '600', flex: 1 }}>
                    {ttx("Archived ·")} {archived.length}
                  </Text>
                  {showArchived
                    ? <CaretDown color={colors.textMuted} size={ICON_SIZE.xs} />
                    : <CaretRight color={colors.textMuted} size={ICON_SIZE.xs} />}
                </View>
              </Pressable>
              {showArchived && archived.map((item, i) => (
                <React.Fragment key={item.id}>{renderCard(item, i)}</React.Fragment>
              ))}
            </View>
        ) : <View style={{ height: 18 }} />}
      />
      <CreateGroupModal
        mode="direct"
        visible={directModalOpen}
        onClose={() => setDirectModalOpen(false)}
        onCreated={conversationId => router.push(`/messages/${conversationId}`)}
      />
      <CreateGroupModal
        visible={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        onCreated={conversationId => router.push(`/messages/${conversationId}`)}
      />
    </SafeAreaView>
  );

  const selectedConversation = selectedId ? conversations.find(c => c.id === selectedId) : undefined;

  if (twoPane) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.bg }}>
        <View style={{ width: 360, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border }}>
          {listPane}
        </View>
        <View style={{ flex: 1 }}>
          {selectedId ? (
            <DMView key={selectedId} id={selectedId} />
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
              <EmptyState
                icon={<ChatCircleText color={colors.textSecondary} size={32} />}
                title={ttx("Your messages")}
                subtitle={ttx("Select a conversation to start reading.")}
              />
            </View>
          )}
        </View>
        {threePane && selectedId && selectedConversation && (
          <ChatDetailsSidebar
            recipient={{
              name: selectedConversation.displayName || selectedConversation.username,
              handle: selectedConversation.isGroup ? undefined : selectedConversation.username,
              subtitle: selectedConversation.isGroup ? `${selectedConversation.memberCount ?? 1} ${ttx('members')}` : undefined,
              avatarUrl: selectedConversation.isGroup ? undefined : selectedConversation.avatarUrl,
              avatarColor: selectedConversation.avatarColor,
            }}
            muted={!!selectedConversation.muted}
            onMute={() => router.push(`/chat-details/${selectedId}`)}
            onSharedMedia={() => router.push(`/chat-media/${selectedId}`)}
            onBlockOrReport={() => router.push({
              pathname: '/report',
              params: {
                targetType: selectedConversation.isGroup ? 'group' : 'user',
                targetId: selectedConversation.isGroup ? selectedId : selectedConversation.userId,
                targetName: selectedConversation.displayName || selectedConversation.username,
              },
            })}
            colors={colors}
          />
        )}
      </View>
    );
  }
  return listPane;
}
