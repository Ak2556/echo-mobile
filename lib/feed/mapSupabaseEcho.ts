import { EchoReaction, FeedItem, PerspectiveType, ReactionCounts } from '../../types';
import { isVideoUri } from '../media/videoMedia';
import { mixedMediaItems } from '../media/postMedia';
import { normalizeLegacyMediaUrl } from '../routing/workerUrl';
import { warmAvatarColor } from '../social/avatarPalette';
import { withoutPlaceholderCaption } from './placeholderCaption';

export type SupabaseProfileRow = {
  id: string;
  username: string;
  display_name: string;
  bio?: string;
  avatar_color: string;
  avatar_url?: string | null;
  is_verified: boolean;
  created_at: string;
  follower_count?: number;
  mood?: string | null;
  mood_expires_at?: string | null;
  pronouns?: string | null;
  /** Posts are visible only to approved followers. */
  is_private?: boolean | null;
  /** ID of the echo the user has pinned to their profile, or null. */
  pinned_echo_id?: string | null;
  is_moderator?: boolean;
  /** Author opt-out for offline saving of their media. */
  allow_downloads?: boolean;
};

export type SupabaseEchoRow = {
  id: string;
  author_id: string;
  title: string;
  prompt: string;
  response: string;
  likes_count: number;
  comment_count: number;
  repost_count: number;
  view_count: number;
  created_at: string;
  media_urls?: string[] | null;
  quoted_echo_id?: string | null;
  parent_echo_id?: string | null;
  remix_root_id?: string | null;
  remix_count?: number | null;
  perspective_type?: PerspectiveType | null;
  perspective_note?: string | null;
  source_url?: string | null;
  source_conversation_id?: string | null;
  thoughtfulness_score?: number | null;
  rank_score?: number;
  distance?: number;
  /** Knowledge-reaction counters. */
  mind_blown_count?: number | null;
  taking_notes_count?: number | null;
  agree_count?: number | null;
  disagree_count?: number | null;
  /** Co-echo: collaborative post with a second author. */
  co_author_id?: string | null;
  co_author_response?: string | null;
  /** Explicit post type. Defaults 'text'; 'musing' etc. stored verbatim. */
  post_type?: string | null;
  /** HLS stream URL for fast video playback */
  hls_url?: string | null;
  /** The song on the post (see lib/feed/postMusic.ts). Not returned by the feed RPCs; fetched beside them. */
  music_title?: string | null;
  music_artist?: string | null;
  music_url?: string | null;
};

/** Build a ReactionCounts object from a raw echo row's reaction columns. */
export function rowToReactionCounts(echo: SupabaseEchoRow): ReactionCounts {
  return {
    mind_blown:   echo.mind_blown_count   ?? 0,
    taking_notes: echo.taking_notes_count ?? 0,
    agree:        echo.agree_count        ?? 0,
    disagree:     echo.disagree_count     ?? 0,
  };
}

/** Check whether a profile's mood field is still within its 24h window. */
export function isMoodActive(mood?: string | null, expiresAt?: string | null): boolean {
  if (!mood || !expiresAt) return false;
  return new Date(expiresAt).getTime() > Date.now();
}

/** Hashtags in a post, without the "#": screens draw them as `#{tag}`. */
export function extractHashtags(text: string): string[] {
  const m = text.match(/#[\wÀ-ɏ]+/gi);
  return m ? [...new Set(m.map(tag => tag.slice(1)))] : [];
}

export function mapEchoRowToFeedItem(
  echo: SupabaseEchoRow,
  author: SupabaseProfileRow | undefined,
  likedSet: Set<string>,
  bookmarkedSet: Set<string>,
  repostedSet: Set<string>,
  userReactions?: EchoReaction[],
  coAuthor?: SupabaseProfileRow | undefined,
): FeedItem {
  const username = author?.username ?? 'unknown';
  // Normalised at the boundary, once: echoes posted before media moved to R2
  // still carry Supabase Storage URLs, and that origin is the one that fails
  // when the project is egress-restricted. Doing it here rather than at each
  // consumer means no screen can forget.
  const mediaUris = echo.media_urls?.length
    ? echo.media_urls.map(url => normalizeLegacyMediaUrl(url))
    : undefined;
  // If we have an HLS transcoded URL, use it directly for instant playback.
  // Otherwise, fallback to scanning media_urls for a raw .mp4 or .mov.
  const videoUri = echo.hls_url
    ? normalizeLegacyMediaUrl(echo.hls_url)
    : mediaUris?.find(isVideoUri);
  // A post that holds photos and a video is shown as one swipeable set, in stored
  // order. The video stays the raw stored URL here (a still frame is taken from it);
  // `mediaUris` is the photos only, as it always was for screens that know nothing
  // about the mix.
  const mediaItems = mixedMediaItems(mediaUris);
  const photoUris = mediaItems ? mediaUris?.filter(uri => !isVideoUri(uri)) : mediaUris;
  const moodActive = isMoodActive(author?.mood, author?.mood_expires_at);
  return {
    id: echo.id,
    userId: echo.author_id,
    username,
    displayName: author?.display_name || username,
    avatarColor: warmAvatarColor(author?.avatar_color, username),
    avatarUrl: normalizeLegacyMediaUrl(author?.avatar_url ?? undefined),
    isVerified: author?.is_verified ?? false,
    // Default true, matching the column default: an author whose profile row
    // has not loaded has not denied anything. The action is still gated on the
    // media existing, so a text echo shows nothing regardless.
    allowDownloads: author?.allow_downloads ?? true,
    // Media posts saved before 2026-12 carry 'Photo post' / 'Video post' when the author wrote no caption.
    prompt: mediaUris?.length || videoUri ? withoutPlaceholderCaption(echo.prompt) : echo.prompt,
    response: echo.response,
    likes: echo.likes_count ?? 0,
    isLiked: likedSet.has(echo.id),
    isBookmarked: bookmarkedSet.has(echo.id),
    isReposted: repostedSet.has(echo.id),
    repostCount: echo.repost_count ?? 0,
    commentCount: echo.comment_count ?? 0,
    viewCount: echo.view_count ?? 0,
    reactionCounts: rowToReactionCounts(echo),
    userReactions,
    authorMood: moodActive ? (author?.mood ?? null) : null,
    hashtags: extractHashtags(`${echo.prompt} ${echo.response}`),
    createdAt: echo.created_at,
    // Prefer the stored post_type for intentional variants (musing, poll),
    // but a row claiming 'text' while carrying media is a legacy mis-write
    // from clients that didn't set post_type on uploads — infer from the
    // media so those posts don't render with their video/photo stripped.
    postType: (() => {
      const stored = echo.post_type as FeedItem['postType'] | null | undefined;
      const inferred = mediaItems ? 'photo' as const : videoUri ? 'video' as const : mediaUris ? 'photo' as const : 'text' as const;
      return stored && stored !== 'text' ? stored : inferred;
    })(),
    mediaUris: mediaItems ? photoUris : videoUri ? undefined : mediaUris,
    videoUri,
    mediaItems,
    quotedEchoId: echo.quoted_echo_id ?? undefined,
    rankScore: echo.rank_score ?? undefined,
    parentEchoId: echo.parent_echo_id ?? undefined,
    remixRootId: echo.remix_root_id ?? undefined,
    remixCount: echo.remix_count ?? undefined,
    perspectiveType: echo.perspective_type ?? undefined,
    perspectiveNote: echo.perspective_note ?? undefined,
    sourceUrl: echo.source_url ?? undefined,
    thoughtfulnessScore: echo.thoughtfulness_score ?? undefined,
    semanticDistance: echo.distance ?? undefined,
    postOrigin: echo.parent_echo_id ? 'remix' : echo.source_conversation_id ? 'chat' : undefined,
    sourceConversationId: echo.source_conversation_id ?? undefined,
    coAuthor: echo.co_author_id ? {
      id: echo.co_author_id,
      username: coAuthor?.username ?? 'unknown',
      displayName: coAuthor?.display_name || coAuthor?.username || 'unknown',
      avatarColor: warmAvatarColor(coAuthor?.avatar_color, coAuthor?.username ?? 'co'),
      avatarUrl: normalizeLegacyMediaUrl(coAuthor?.avatar_url ?? undefined),
      isVerified: coAuthor?.is_verified ?? false,
    } : undefined,
    coAuthorResponse: echo.co_author_response ?? undefined,
    musicTitle: echo.music_title || undefined,
    musicArtist: echo.music_title ? (echo.music_artist || undefined) : undefined,
    musicUrl: echo.music_title ? (echo.music_url || undefined) : undefined,
  };
}
