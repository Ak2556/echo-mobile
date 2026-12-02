import { useQuery } from '@tanstack/react-query';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { fetchEchoLikers } from '../../lib/supabaseEchoApi';
import { User } from '../../types';

export type Liker = User & { likedAt: string };

/** The people who liked one post, newest first. */
export function useEchoLikers(echoId: string | undefined) {
  return useQuery({
    queryKey: ['echo-likers', echoId],
    enabled: !!echoId && isSupabaseRemote(),
    staleTime: 1000 * 20,
    queryFn: async (): Promise<Liker[]> => {
      if (!echoId) return [];
      const rows = await fetchEchoLikers(echoId);
      return rows.map(({ profile: p, likedAt }) => ({
        id: p.id,
        username: p.username,
        displayName: p.display_name || p.username,
        avatarColor: p.avatar_color || '#3B82F6',
        avatarUrl: p.avatar_url ?? undefined,
        bio: p.bio ?? '',
        isVerified: p.is_verified,
        isPrivate: p.is_private === true,
        followerCount: 0,
        followingCount: 0,
        echoCount: 0,
        createdAt: new Date().toISOString(),
        likedAt,
      }));
    },
  });
}
