import React, { useState } from 'react';
import { openRoute } from '../../lib/routing/openRoute';
import { ICON_SIZE } from '../../lib/ui/icons';
import { Share, View, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ResponsiveScreen } from '../../components/ui/ResponsiveScreen';
import { SpeakButton } from '../../components/ui/SpeakButton';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { safeBack } from '../../lib/routing/safeBack';
import { FlashList } from '@shopify/flash-list';
import Animated, { FadeInDown, useAnimatedStyle, useSharedValue, withSpring, withSequence } from 'react-native-reanimated';
import {
  SealCheck, DotsThreeOutline, Envelope,
  UserMinus, Flag, ShareNetwork, Images, Lock, Compass, PencilSimple, ChatTeardropDots,
} from 'phosphor-react-native';
import { ActionSheet, ActionItem } from '../../components/common/ActionSheet';
import { ConnectionPanel } from '../../components/common/ConnectionPanel';
import { EmptyState } from '../../components/common/EmptyState';
import { PostsGrid } from '../../components/profile/PostsGrid';
import { ThinkingFingerprintCard } from '../../components/feed/ThinkingFingerprintCard';
import { ProfileHeaderSkeleton, FeedCardSkeleton } from '../../components/ui/Skeleton';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { Button } from '../../components/ui/Button';
import { ProfileAvatar } from '../../components/ui/ProfileAvatar';
import { ProfilePhotoPreview } from '../../components/ui/ProfilePhotoPreview';
import { showToast } from '../../components/ui/Toast';
import { useAppStore } from '../../store/useAppStore';
import { useTheme, usePresenceUpdates } from '../../lib/ui/theme';
import { usePresence } from '../../lib/social/presence';
import { presencePhrase, usePresenceStore } from '../../lib/social/presenceCore';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { useFeed } from '../../hooks/useFeed';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { useRemoteProfileBundle } from '../../hooks/queries/useRemoteProfile';
import { useQuery } from '@tanstack/react-query';
import { fetchRemoteRepostsByUser } from '../../lib/supabaseEchoApi';
import { useActiveVideoTracking } from '../../hooks/useActiveVideoTracking';
import { useToggleRemoteFollow } from '../../hooks/useSupabaseSocial';
import { useToggleRemoteBlock, useToggleRemoteMute } from '../../hooks/queries/useBlockMute';
import { useStartRemoteConversation } from '../../hooks/queries/useDMs';
import { buildCreatorProfile } from '../../lib/feed/echoUX';
import { userUrl } from '../../lib/routing/echoUrl';
import { ttx } from '../../lib/i18n/i18n';
import { countLabel } from '../../lib/ui/a11yCount';
import { ProfileRank } from '../../components/ranks/ProfileRank';
import { personName } from '../../lib/social/personName';
import { BackButton } from '../../components/ui/BackButton';
import { confirmAction } from '../../lib/ui/confirm';

// FlashList still owns the header and scrolling; the grid is the footer.
const EMPTY_LIST: any[] = [];

export const PROFILE_SECTIONS = ['echoes', 'photos', 'flows', 'reechoed'] as const;
export type ProfileSection = (typeof PROFILE_SECTIONS)[number];

const SECTION_LABELS: Record<ProfileSection, string> = {
  echoes: 'Echoes',
  photos: 'Photos',
  flows: 'Reverb',
  reechoed: 'Reposts',
};

/**
 * Split a profile's posts into the sections the tab bar offers.
 *
 * `postType` is the intent recorded at publish time, but four production rows
 * carry a video as their only media while typed otherwise, so the media itself
 * is checked too — a post is a Flow if it has a video, whatever it claims.
 * Reposts are not derived here; they belong to another author and are fetched
 * separately.
 */
export function splitProfileSections(echoes: any[]) {
  const flows = echoes.filter(e => e.postType === 'video' || !!e.videoUri);
  const flowIds = new Set(flows.map(e => e.id));
  const photos = echoes.filter(
    e => !flowIds.has(e.id) && (e.postType === 'photo' || (e.mediaUris?.length ?? 0) > 0),
  );
  return { echoes, photos, flows };
}

function ProfileSections({ section, onChange, counts, colors }: any) {
  return (
    <View
      style={{ flexDirection: 'row', paddingHorizontal: 12, marginBottom: 8 }}
      accessibilityRole="tablist"
    >
      {PROFILE_SECTIONS.map(key => {
        const active = section === key;
        const count = counts?.[key];
        return (
          <AnimatedPressable
            key={key}
            onPress={() => onChange(key)}
            scaleValue={0.95}
            haptic="light"
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${SECTION_LABELS[key]}${typeof count === 'number' ? `, ${count}` : ''}`}
            style={{
              flex: 1,
              alignItems: 'center',
              paddingVertical: 10,
              borderBottomWidth: 2,
              // The inactive underline is transparent rather than absent so the
              // row does not shift by two pixels when the selection moves.
              borderBottomColor: active ? colors.accent : 'transparent',
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: active ? colors.text : colors.textMuted,
                fontSize: 12,
                fontWeight: active ? '700' : '600',
              }}
            >
              {ttx(SECTION_LABELS[key])}
              {typeof count === 'number' ? ` \u00B7 ${count}` : ''}
            </Text>
          </AnimatedPressable>
        );
      })}
    </View>
  );
}

function ProfileHeader({ user, echoeCount, following, requested, blocked, muted, onFollow, onMessage, messageLoading, onReport, onBlock, onMute, onShare, showMenu, setShowMenu, isSelf, router, creatorProfile, fingerprintUserId, section, onSectionChange, sectionCounts }: any) {
  const { colors, radius, animation, isUserOnline, fontSizes, font } = useTheme();
  usePresenceUpdates(); // re-render when this person comes or goes online
  const online = isUserOnline(user.id);
  usePresence(isSelf ? [] : [user.id]);
  const presenceText = presencePhrase(usePresenceStore(s => s.byUser[user.id]));
  const primaryTopic = creatorProfile?.topics?.[0];
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);
  const followScale = useSharedValue(1);
  const followAnim = useAnimatedStyle(() => ({
    transform: [{ scale: followScale.value }],
  }));

  const handleFollow = () => {
    followScale.value = withSequence(
      withSpring(0.9, { damping: 10, stiffness: 400 }),
      withSpring(1.05, { damping: 10, stiffness: 300 }),
      withSpring(1, { damping: 12, stiffness: 300 })
    );
    onFollow();
    if (requested) showToast(`Request to @${user.username} withdrawn`, '');
    else if (following) showToast(`Unfollowed @${user.username}`, '');
    else if (user.isPrivate) showToast(`Asked to follow @${user.username}`, 'Requested');
    else showToast(`Following @${user.username}`, 'Following');
  };

  const menuActions: ActionItem[] = [
    ...(!isSelf ? [{
      key: 'mute',
      label: muted ? 'Unmute' : 'Mute',
      icon: <UserMinus color={colors.textSecondary} size={ICON_SIZE.md} />,
      onPress: onMute,
    }, {
      key: 'block',
      label: blocked ? 'Unblock' : 'Block',
      icon: <UserMinus color={colors.danger} size={ICON_SIZE.md} />,
      destructive: !blocked,
      onPress: onBlock,
    }] : []),
    {
      key: 'report',
      label: 'Report',
      icon: <Flag color={colors.warning} size={ICON_SIZE.md} weight="fill" />,
      destructive: true,
      onPress: onReport,
    },
  ];

  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8 }}>
        <BackButton />
        <AnimatedPressable style={{ padding: 4 }}
          onPress={() => setShowMenu(true)}
          scaleValue={0.88}
          haptic="light"
          accessibilityLabel={ttx("Profile options")}
          accessibilityHint={ttx("Opens block, mute, and report menu")}
        >
          <DotsThreeOutline color={colors.text} size={ICON_SIZE.lg} />
        </AnimatedPressable>
      </View>

      <ActionSheet
        visible={showMenu}
        onClose={() => setShowMenu(false)}
        subtitle={`@${user.username}`}
        actions={menuActions}
      />

      <Animated.View style={{ alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 }} entering={animation(FadeInDown.delay(100).duration(220))}>
        <AnimatedPressable
          onPress={() => user.avatarUrl ? setPhotoPreviewOpen(true) : undefined}
          disabled={!user.avatarUrl}
          // With no photo the button is disabled, and a disabled button is drawn
          // at 45%, so the initial looked greyed out (2026-11-27).
          dimWhenDisabled={false}
          accessibilityRole={user.avatarUrl ? 'button' : undefined}
          accessibilityLabel={user.avatarUrl ? 'Open profile photo' : undefined}
          style={{ marginBottom: 12 }}
          scaleValue={0.93}
          haptic="light"
        >
          <View style={{ position: 'relative' }}>
            <ProfileAvatar
              displayName={personName(user)}
              avatarColor={user.avatarColor}
              avatarUrl={user.avatarUrl}
              size={82}
              isVerified={false}
            />
            {online && (
              <View style={[{ position: 'absolute', bottom: 12, right: 4, width: 16, height: 16, borderRadius: radius.full }, { backgroundColor: colors.success, borderWidth: 2.5, borderColor: colors.bg }]} />
            )}
          </View>
        </AnimatedPressable>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
          <Text style={{ color: colors.text, fontSize: fontSizes.title, fontWeight: '700' }}>{personName(user)}</Text>
          {user.isVerified && <SealCheck color={colors.accent} size={ICON_SIZE.md} weight="fill" />}
        </View>
        {/* Once, when the name is the handle ("monubhunga / @monubhunga"). */}
        {personName(user).toLowerCase() !== (user.username ?? '').toLowerCase() ? (
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, marginBottom: 8 }}>@{user.username}</Text>
        ) : <View style={{ height: 8 }} />}
        <View style={{ marginTop: -4, marginBottom: 8 }}>
          <ProfileRank userId={user.id} />
        </View>
        {!isSelf && presenceText && (
          <Text style={{ color: online ? colors.success : colors.textMuted, fontSize: fontSizes.meta, marginBottom: 8 }}>{ttx(presenceText)}</Text>
        )}
        {user.bio ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 16, paddingHorizontal: 20 }}>
            <Text style={{ color: colors.textSecondary, textAlign: 'center', fontSize: fontSizes.label, flexShrink: 1 }}>{user.bio}</Text>
            <SpeakButton text={user.bio} id={`bio:${user.id}`} size={15} />
          </View>
        ) : null}
        {creatorProfile?.topics?.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginBottom: 16 }}>
            {creatorProfile.topics.map((topic: string) => (
              <AnimatedPressable
                key={topic}
                onPress={() => openRoute({ pathname: '/(tabs)/explore', params: { q: topic } })}
                accessibilityRole="button"
                accessibilityLabel={`Explore ${topic}`}
                scaleValue={0.94}
                haptic="light"
                style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.full, backgroundColor: colors.accentMuted }}
              >
                <Text style={{ color: colors.accent, fontSize: fontSizes.meta, fontWeight: '700' }}>#{topic}</Text>
              </AnimatedPressable>
            ))}
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 32, marginBottom: 16 }}>
          <View style={{ alignItems: "center" }} accessible accessibilityLabel={countLabel(echoeCount, ttx('Echo'), ttx('Echoes'))}>
            <Text style={[font.display, { color: colors.text, fontSize: 18 }]}>{echoeCount}</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>{ttx("Echoes")}</Text>
          </View>
          <AnimatedPressable onPress={() => router.push({ pathname: '/followers', params: { userId: user.id, tab: 'followers' } })} style={{ alignItems: "center" }} scaleValue={0.92} haptic="light" accessibilityRole="button" accessibilityLabel={countLabel(user.followerCount, ttx('follower'), ttx('followers'))}>
            <Text style={[font.display, { color: colors.text, fontSize: 18 }]}>{user.followerCount}</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>{ttx("Followers")}</Text>
          </AnimatedPressable>
          <AnimatedPressable onPress={() => router.push({ pathname: '/followers', params: { userId: user.id, tab: 'following' } })} style={{ alignItems: "center" }} scaleValue={0.92} haptic="light" accessibilityRole="button" accessibilityLabel={`${ttx('Following')} ${user.followingCount ?? 0}`}>
            <Text style={[font.display, { color: colors.text, fontSize: 18 }]}>{user.followingCount}</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>{ttx("Following")}</Text>
          </AnimatedPressable>
        </View>

        {!isSelf && (
          <View style={{ flexDirection: 'row', gap: 10, alignSelf: 'stretch', paddingHorizontal: 16 }}>
            <Animated.View style={[followAnim, { flex: 1 }]}>
              <Button label={following ? ttx('Following') : requested ? ttx('Requested') : ttx('Follow')} onPress={handleFollow} variant={following || requested ? 'secondary' : 'primary'} fullWidth />
            </Animated.View>
            <AnimatedPressable
              onPress={onMessage}
              disabled={messageLoading}
              style={{ width: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.lg, backgroundColor: colors.surfaceHover, borderWidth: 1, borderColor: colors.border, opacity: messageLoading ? 0.55 : 1 }}
              scaleValue={0.92}
              haptic="light"
              accessibilityLabel={ttx('Message')}
            >
              <Envelope color={colors.text} size={ICON_SIZE.md} />
            </AnimatedPressable>
            <AnimatedPressable
              onPress={onShare}
              style={{ width: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.lg, backgroundColor: colors.surfaceHover, borderWidth: 1, borderColor: colors.border }}
              scaleValue={0.92}
              haptic="light"
              accessibilityLabel={ttx('Share profile')}
            >
              <ShareNetwork color={colors.text} size={ICON_SIZE.md} />
            </AnimatedPressable>
          </View>
        )}
      </Animated.View>

      {fingerprintUserId ? <ThinkingFingerprintCard userId={fingerprintUserId} isSelf={isSelf} /> : null}

      <View style={{ marginHorizontal: 16, marginBottom: 16 }}>
        <ConnectionPanel
          actions={[
            // Message lives in the primary action row above (the envelope
            // button), so it isn't repeated here; self gets Edit profile.
            ...(isSelf ? [{
              key: 'edit',
              label: 'Edit profile',
              icon: <PencilSimple color={colors.textSecondary} size={18} />,
              onPress: () => router.push('/edit-profile'),
              emphasis: 'primary' as const,
            }] : []),
            ...(primaryTopic ? [{
              key: 'topic',
              label: `Explore #${primaryTopic}`,
              icon: <Compass color={colors.textSecondary} size={18} />,
              onPress: () => openRoute({ pathname: '/(tabs)/explore', params: { q: primaryTopic } }),
            }] : []),
            {
              key: 'thinking',
              label: 'Thinking partners',
              icon: <ChatTeardropDots color={colors.textSecondary} size={18} />,
              onPress: () => router.push('/thinking-partners'),
            },
          ]}
        />
      </View>

      <View style={[{ marginHorizontal: 16, marginBottom: 8 }, { borderBottomWidth: 1, borderBottomColor: colors.border }]} />
      <ProfileSections
        section={section}
        onChange={onSectionChange}
        counts={sectionCounts}
        colors={colors}
      />
      <ProfilePhotoPreview
        visible={photoPreviewOpen}
        imageUrl={user.avatarUrl}
        displayName={personName(user)}
        onClose={() => setPhotoPreviewOpen(false)}
      />
    </View>
  );
}

export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  // Without this, VideoPreview never becomes the active video and a video echo
  // renders as a black rectangle: the player mounts, never starts, never paints.
  const videoTracking = useActiveVideoTracking();
  const layout = useResponsiveLayout();
  const remote = isSupabaseRemote();
  const remoteBundle = useRemoteProfileBundle(remote ? id : undefined);
  const [section, setSection] = useState<ProfileSection>('echoes');
  // `id` may be a username, so the reposts query keys on the resolved profile
  // id from the bundle. Fetched only when the tab is opened — most visitors
  // never look at Reechoed, and it is a second round-trip.
  const profileUserId = remoteBundle.data?.user?.id;
  const reposts = useQuery({
    queryKey: ['profile', 'reposts', profileUserId],
    queryFn: () => fetchRemoteRepostsByUser(profileUserId!),
    enabled: !!profileUserId && section === 'reechoed',
    staleTime: 60_000,
  });
  const followMut = useToggleRemoteFollow();
  const blockMut = useToggleRemoteBlock();
  const muteMut = useToggleRemoteMute();
  const startConvMut = useStartRemoteConversation();
  const { colors } = useTheme();

  const {
    getUser, isFollowing, toggleFollow, isBlocked, toggleBlock, isMuted, toggleMute, getOrCreateConversation,
    username, displayName, avatarColor, avatarUrl, bio,
  } = useAppStore();
  const { data: feed } = useFeed();
  const [showMenu, setShowMenu] = useState(false);

  const openDirectMessage = async (targetUser: any) => {
    if (!targetUser?.id || startConvMut.isPending) return;
    try {
      if (remote) {
        const convId = await startConvMut.mutateAsync(targetUser.id);
        router.push(`/messages/${convId}`);
        return;
      }
      const convId = getOrCreateConversation(targetUser);
      router.push(`/messages/${convId}`);
    } catch {
      showToast('Could not open messages', 'Error');
    }
  };

  if (remote) {
    if (remoteBundle.isPending) {
      return (
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
          <ProfileHeaderSkeleton />
          <FeedCardSkeleton />
          <FeedCardSkeleton />
        </SafeAreaView>
      );
    }
    if (!remoteBundle.data) {
      // Distinguish a fetch failure from a genuinely missing profile —
      // showing "not found" for a network/RLS error sent us debugging the
      // wrong thing entirely.
      const errMessage = remoteBundle.error
        ? (remoteBundle.error as Error).message || 'Something went wrong loading this profile.'
        : null;
      return (
        <SafeAreaView style={[{ alignItems: 'center', justifyContent: 'center' }, { flex: 1, backgroundColor: colors.bg }]}>
          <Text style={{ color: colors.textSecondary, textAlign: 'center', paddingHorizontal: 32 }}>
            {errMessage ? `Couldn't load profile\n${errMessage}` : 'User not found'}
          </Text>
          {errMessage ? (
            <AnimatedPressable style={{ marginTop: 16 }} onPress={() => remoteBundle.refetch()} scaleValue={0.95} haptic="light">
              <Text style={{ color: colors.accent }}>{ttx("Retry")}</Text>
            </AnimatedPressable>
          ) : null}
          <AnimatedPressable style={{ marginTop: 16 }} onPress={() => safeBack()} scaleValue={0.95} haptic="light">
            <Text style={{ color: colors.accent }}>{ttx("Go Back")}</Text>
          </AnimatedPressable>
        </SafeAreaView>
      );
    }

    const { user, echoes, isFollowing: remoteFollowing, isRequested: remoteRequested, isSelf, pinnedEcho } = remoteBundle.data;
    // A private account shows its posts only to approved followers; the server already
    // returns none to anyone else, so this is the explanation, not the protection.
    const lockedOut = !isSelf && user.isPrivate === true && !remoteFollowing;
    const blocked = isBlocked(user.id);
    const muted = isMuted(user.id);
    const creatorProfile = buildCreatorProfile(user, echoes);
    // Hoist the pinned echo to the top of the list, deduped against the
    // regular reverse-chron echoes so it doesn't render twice.
    const orderedEchoes = pinnedEcho
      ? [pinnedEcho, ...echoes.filter(e => e.id !== pinnedEcho.id)]
      : echoes;

    const buckets = splitProfileSections(orderedEchoes);
    const sectionCounts = {
      echoes: buckets.echoes.length,
      photos: buckets.photos.length,
      flows: buckets.flows.length,
      // Undefined until the tab is opened, so the label shows no count rather
      // than a confident zero for a list that has not been fetched.
      reechoed: reposts.data?.length,
    };
    const listData =
      section === 'photos' ? buckets.photos
      : section === 'flows' ? buckets.flows
      : section === 'reechoed' ? (reposts.data ?? [])
      : buckets.echoes;

    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
        <FlashList
          {...videoTracking}
          // The grid renders as one block under the header rather than a row
          // per item: a profile holds tens of posts, not thousands, and
          // PostsGrid needs the whole set to lay out its wrap. Keeping
          // FlashList preserves the existing header, scroll and empty states.
          data={EMPTY_LIST}
          renderItem={() => null}
          keyExtractor={(_item, index) => String(index)}
          ListFooterComponent={
              lockedOut ? (
                <View style={{ paddingTop: 56 }}>
                  <EmptyState
                    icon={<Lock color={colors.accent} size={ICON_SIZE.xl} weight="duotone" />}
                    title={ttx("This account is private")}
                    subtitle={remoteRequested ? ttx("Your request is waiting for them to answer.") : ttx("Ask to follow to see their echoes.")}
                  />
                </View>
              ) : listData.length === 0 ? (
                <View style={{ paddingTop: 56 }}>
                  <EmptyState
                    icon={<Images color={colors.accent} size={ICON_SIZE.xl} weight="duotone" />}
                    title={ttx("No echoes yet")}
                    subtitle={ttx("When they publish, you’ll see it here.")}
                  />
                </View>
              ) : (
              <PostsGrid
                echoes={listData}
                onPressEcho={(echo) => router.push(`/thread/${echo.id}`)}
                avatarColor={user.avatarColor}
                containerWidth={layout.contentWidth}
              />
            )
          }
          ListHeaderComponent={
            <ProfileHeader
              user={user}
              echoeCount={echoes.length}
              section={section}
              onSectionChange={setSection}
              sectionCounts={sectionCounts}
              following={remoteFollowing}
              requested={remoteRequested}
              blocked={blocked}
              muted={muted}
              onFollow={() => followMut.mutate(
                remoteFollowing ? { userId: user.id, follow: false }
                : remoteRequested ? { userId: user.id, follow: false, mode: 'cancel-request' }
                : { userId: user.id, follow: true, mode: user.isPrivate ? 'request' : undefined },
              )}
              onMessage={() => { void openDirectMessage(user); }}
              messageLoading={startConvMut.isPending}
              onShare={() => { void Share.share({ message: userUrl(user.username), url: userUrl(user.username) }); }}
              onReport={() => router.push({ pathname: '/report', params: { targetType: 'user', targetId: user.id, targetName: user.username } })}
              onMute={() => {
                if (remote) {
                  muteMut.mutate({ targetUserId: user.id, mute: !muted });
                } else {
                  toggleMute(user.id);
                }
              }}
              onBlock={() => {
                void confirmAction({
                  title: blocked ? 'Unblock User' : 'Block User',
                  message: blocked ? `Unblock @${user.username}?` : `Block @${user.username}?`,
                  confirmLabel: blocked ? 'Unblock' : 'Block',
                  destructive: true,
                }).then(async (confirmed) => {
                  if (!confirmed) return;
                  if (remote) {
                          blockMut.mutate({ targetUserId: user.id, block: !blocked });
                        } else {
                          toggleBlock(user.id);
                        }
                });
              }}
              showMenu={showMenu}
              setShowMenu={setShowMenu}
              isSelf={isSelf}
              router={router}
              creatorProfile={creatorProfile}
              fingerprintUserId={user.id}
            />
          }
        />
      </SafeAreaView>
    );
  }


  let user = id === 'me' ? {
    id: 'me',
    username,
    displayName,
    avatarColor,
    avatarUrl,
    bio,
    followerCount: 0,
    followingCount: 0,
    echoCount: 0,
    isVerified: false,
    createdAt: new Date().toISOString()
  } : (id ? getUser(id) : undefined);

  const following = id && id !== 'me' ? isFollowing(id) : false;
  const blocked = id && id !== 'me' ? isBlocked(id) : false;
  const muted = id && id !== 'me' ? isMuted(id) : false;
  const userEchoes = (feed || []).filter(item => item.username === user?.username);
  const creatorProfile = user ? buildCreatorProfile(user as any, userEchoes) : null;

  if (!user) {
    return (
      <SafeAreaView style={[{ alignItems: 'center', justifyContent: 'center' }, { flex: 1, backgroundColor: colors.bg }]}>
        <Text style={{ color: colors.textSecondary }}>{ttx("User not found")}</Text>
        <AnimatedPressable style={{ marginTop: 16 }} onPress={() => safeBack()} scaleValue={0.95} haptic="light">
          <Text style={{ color: colors.accent }}>{ttx("Go Back")}</Text>
        </AnimatedPressable>
      </SafeAreaView>
    );
  }

  return (
    <ResponsiveScreen>
        <FlashList
          {...videoTracking}
          // Same grid as the remote path, so the offline profile does not
          // look like a different screen.
          data={EMPTY_LIST}
          renderItem={() => null}
          keyExtractor={(_item, index) => String(index)}
          ListFooterComponent={
            userEchoes.length === 0 ? (
              <View style={{ paddingTop: 56 }}>
                <EmptyState
                  icon={<Images color={colors.accent} size={ICON_SIZE.xl} weight="duotone" />}
                  title={ttx("No echoes yet")}
                  subtitle={ttx("When they publish, you’ll see it here.")}
                />
              </View>
            ) : (
              <PostsGrid
                echoes={userEchoes}
                onPressEcho={(echo) => router.push(`/thread/${echo.id}`)}
                avatarColor={user.avatarColor}
                containerWidth={layout.contentWidth}
              />
            )
          }
        ListHeaderComponent={
          <ProfileHeader
            user={user}
            echoeCount={user.echoCount}
            following={following}
            blocked={blocked}
            muted={muted}
            onFollow={() => toggleFollow(user.id)}
            onMessage={() => { void openDirectMessage(user); }}
            messageLoading={startConvMut.isPending}
            onShare={() => { void Share.share({ message: userUrl(user.username), url: userUrl(user.username) }); }}
            onReport={() => router.push({ pathname: '/report', params: { targetType: 'user', targetId: user.id, targetName: user.username } })}
            onMute={() => toggleMute(user.id)}
            onBlock={() => {
              void confirmAction({
                title: blocked ? 'Unblock User' : 'Block User',
                message: blocked ? `Unblock @${user.username}?` : `Block @${user.username}?`,
                confirmLabel: blocked ? 'Unblock' : 'Block',
                destructive: true,
              }).then(async (confirmed) => {
                if (!confirmed) return;
                toggleBlock(user.id);
              });
            }}
            showMenu={showMenu}
            setShowMenu={setShowMenu}
            isSelf={false}
            router={router}
            creatorProfile={creatorProfile}
          />
        }
      />
    </ResponsiveScreen>
  );
}
