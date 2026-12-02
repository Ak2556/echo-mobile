import React from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import { Heart } from 'phosphor-react-native';
import { ResponsiveScreen } from '../../components/ui/ResponsiveScreen';
import { ScreenHeader } from '../../components/ui/ScreenHeader';
import { UserRow } from '../../components/feed/UserRow';
import { UserRowSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/common/EmptyState';
import { ErrorState, classifyError } from '../../components/common/ErrorState';
import { useAppStore } from '../../store/useAppStore';
import { useTheme } from '../../lib/ui/theme';
import { useEchoLikers } from '../../hooks/queries/useEchoLikers';
import { ttx } from '../../lib/i18n/i18n';

/** Who liked a post: opened by holding the Like button of any post, or from the post's menu. */
export default function LikesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const me = useAppStore(s => s.userId);
  const likers = useEchoLikers(id);
  const data = likers.data ?? [];

  return (
    <ResponsiveScreen>
      <ScreenHeader title={data.length > 0 ? `${ttx("Likes")} (${data.length})` : ttx("Likes")} />
      {likers.isPending ? (
        <View style={{ paddingTop: 8 }}>
          <UserRowSkeleton />
          <UserRowSkeleton />
          <UserRowSkeleton />
        </View>
      ) : likers.isError && data.length === 0 ? (
        <ErrorState kind={classifyError(likers.error)} onRetry={() => likers.refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={<Heart color={colors.accent} size={32} />}
          title={ttx("No likes yet")}
          subtitle={ttx("When someone likes this post, they show up here.")}
        />
      ) : (
        <FlashList
          data={data}
          keyExtractor={item => item.id}
          // The list is newest-first and is shown from the cache before it is refetched, so the
          // fresh result usually puts new likers at the top. FlashList keeps the row you are
          // looking at pinned by default, which pushed those new rows above the screen: the
          // header said "Likes (3)" over two rows, and the missing one was the newest.
          maintainVisibleContentPosition={{ disabled: true }}
          renderItem={({ item }) => (
            <UserRow
              user={item}
              onPress={() => router.push(`/user/${item.id}`)}
              showFollowButton={item.id !== me}
              showFollowsYouBadge={false}
            />
          )}
        />
      )}
    </ResponsiveScreen>
  );
}
