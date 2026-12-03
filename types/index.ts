export interface User {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl?: string;
  bio: string;
  isVerified: boolean;
  followerCount: number;
  followingCount: number;
  echoCount: number;
  createdAt: string;
  /** Optional pronouns shown on profile (he/him, she/her, they/them, …). */
  pronouns?: string | null;
  /** 60-char status that expires after 24 hours. Hidden when expired. */
  mood?: string | null;
  moodExpiresAt?: string | null;
  /** Posts are visible only to approved followers; following needs approval. */
  isPrivate?: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  lastMessage: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface PollOption {
  id: string;
  text: string;
  votes: number;
}

export interface Poll {
  question: string;
  options: PollOption[];
  totalVotes: number;
  userVote?: string;  // option id the current user voted for
  endsAt?: string;   // ISO string — poll expiry
}

/** Knowledge-curation reactions — distinct from the heart-like signal. */
export type EchoReaction = 'mind_blown' | 'taking_notes' | 'agree' | 'disagree';

export type PerspectiveType = 'agree' | 'challenge' | 'reframe' | 'story' | 'evidence' | 'question';

export interface PerspectiveCounts {
  agree: number;
  challenge: number;
  reframe: number;
  story: number;
  evidence: number;
  question: number;
}

export interface ReactionCounts {
  mind_blown: number;
  taking_notes: number;
  agree: number;
  disagree: number;
}

/** One page of a post that mixes photos and a video, in display order. */
export type MediaItem =
  | { kind: 'photo'; uri: string }
  | { kind: 'video'; uri: string };

export interface FeedItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl?: string;
  isVerified: boolean;
  prompt: string;
  response: string;
  likes: number;
  isLiked: boolean;
  isBookmarked: boolean;
  isReposted: boolean;
  repostCount: number;
  commentCount: number;
  viewCount: number;
  /** Reaction-pile counts (per reaction kind). Server-computed. */
  reactionCounts?: ReactionCounts;
  /** Reactions the current viewer has given to this echo. */
  userReactions?: EchoReaction[];
  /** Author's current mood/status — surfaces above name if not expired. */
  authorMood?: string | null;
  hashtags: string[];
  createdAt: string;
  postOrigin?: 'chat' | 'manual' | 'remix';
  sourceConversationId?: string;
  topicLabels?: string[];
  editorialTitle?: string;
  authorNote?: string;
  visibility?: 'public' | 'followers';
  /**
   * Whether this echo's author permits their media to be saved to a device.
   * Defaults true when the author's profile is not loaded — the column itself
   * defaults true, so an absent value means "not yet known", not "denied".
   */
  allowDownloads?: boolean;
  pinned?: boolean;
  series?: string;
  conversationContext?: string;
  publishChecklist?: {
    clarity: boolean;
    relevance: boolean;
    privacy: boolean;
    completeness: boolean;
  };
  // Rich media
  postType?: 'text' | 'photo' | 'video' | 'poll' | 'musing';
  mediaUris?: string[];   // photo URIs, up to 6 (local device or remote Supabase Storage)
  videoUri?: string;      // single video URI (local or remote)
  /**
   * The post's media in the order it is shown, set only when it holds both photos
   * and a video. `mediaUris` then lists just the photos and `videoUri` the video,
   * so every screen that knows only those two fields still shows the photos.
   */
  mediaItems?: MediaItem[];
  videoQualities?: { label: string; uri: string }[]; // quality tiers for picker
  poll?: Poll;
  // If this is a repost
  repostedBy?: string;
  repostedByUsername?: string;
  // Quote-repost: a reference to the original echo this echo is quoting.
  quotedEchoId?: string;
  quotedEcho?: {
    id: string;
    username: string;
    displayName: string;
    avatarColor: string;
    avatarUrl?: string;
    prompt: string;
    response: string;
    isVerified?: boolean;
  };
  isPending?: boolean;
  // Server-computed ranking score — present on remote items, absent on local/seed items.
  rankScore?: number;
  // Pagination-only: set on the LAST item of a personal-feed page to the
  // (score, id) of the deepest candidate the client-side diversity trim
  // actually examined, when that differs from this item's own (rankScore,
  // id). The author cap can reject rows scoring above everything kept on the
  // page; building the next keyset cursor from this item's own rankScore
  // would re-fetch those rejected rows on every later page, where they are
  // rejected again forever. See lib/feed/feedSelection.ts (`selectWithDiversity`)
  // and fetchPersonalFeed in lib/supabaseEchoApi.ts. Never rendered.
  personalFeedCursor?: { score: number; id: string };
  // Remix lineage
  parentEchoId?: string;
  remixRootId?: string;
  remixCount?: number;
  parentAuthorUsername?: string;
  parentTitle?: string;
  perspectiveType?: PerspectiveType;
  perspectiveNote?: string;
  sourceUrl?: string;
  // Quality / discovery
  thoughtfulnessScore?: number;
  semanticDistance?: number;
  // Co-echo: a collaborative post — the co-author writes a parallel response.
  coAuthor?: {
    id: string;
    username: string;
    displayName: string;
    avatarColor: string;
    avatarUrl?: string;
    isVerified?: boolean;
  };
  coAuthorResponse?: string;

  // Music Features. A song is shown and linked to Spotify, never played: see lib/media/spotifyLink.ts.
  musicTitle?: string;
  musicArtist?: string;
  /** Canonical open.spotify.com track link, when the song has one. */
  musicUrl?: string;
  /** Cover art the composer already had; the optimistic card only. Posts from the server fetch it (spotifyCover.ts). */
  musicCoverUrl?: string;
}

export interface ConversationSnapshotMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface EvolutionGroup {
  rootId: string;
  rootTitle: string | null;
  rootPrompt: string;
  rootResponse: string;
  rootCreatedAt: string;
  rootMediaUrls?: string[];
  rootAuthorId: string;
  rootUsername: string;
  rootDisplayName: string;
  rootAvatarColor: string;
  rootAvatarUrl?: string;
  rootIsVerified: boolean;
  branchCount: number;
  perspectiveCounts?: PerspectiveCounts;
  uniqueAuthors: number;
  treeEngagement: number;
  newestRemixAt: string | null;
}

export interface RemixTreeNode {
  id: string;
  parentEchoId: string | null;
  depth: number;
  authorId: string;
  title: string | null;
  prompt: string;
  response: string;
  likesCount: number;
  commentCount: number;
  repostCount: number;
  remixCount: number;
  perspectiveType?: PerspectiveType;
  perspectiveNote?: string;
  sourceUrl?: string;
  createdAt: string;
  mediaUrls?: string[];
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl?: string;
  isVerified: boolean;
}

export interface Comment {
  id: string;
  echoId: string;
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl?: string;
  isVerified: boolean;
  content: string;
  likes: number;
  isLiked: boolean;
  parentId?: string; // for replies
  replyCount: number;
  createdAt: string;
}

export interface Notification {
  id: string;
  type: 'like' | 'comment' | 'follow' | 'repost' | 'mention' | 'dm' | 'reaction' | 'bookmark' | 'quote' | 'report_resolved' | 'content_removed' | 'appeal_resolved' | 'friend_post' | 'social_task_update';
  fromUserId: string;
  fromUsername: string;
  fromDisplayName: string;
  fromAvatarColor: string;
  fromAvatarUrl?: string;
  targetId?: string; // echo or comment id
  targetPreview?: string;
  /** Snippet of the target echo (its title/prompt) so the row shows which
   *  echo was liked/replied to — filled in by the notifications fetch. */
  targetEchoPreview?: string;
  isRead: boolean;
  createdAt: string;
  /**
   * Set on synthesized notifications that represent N grouped notifications
   * of the same type targeting the same object. UI surfaces this as a "+N"
   * pill on the row so users know more is collapsed underneath.
   */
  groupCount?: number;
}

export interface DirectMessage {
  id: string;
  senderId: string;
  content: string;
  isRead: boolean;
  createdAt: string;
  kind?: 'text' | 'echo' | 'image' | 'link' | 'contact';
  sharedEchoId?: string;
  sharedEchoTitle?: string;
  sharedEchoPreview?: string;
  sharedEchoAuthor?: string;
  mediaUrl?: string;
  linkUrl?: string;
  linkTitle?: string;
  linkSubtitle?: string;
  contactUserId?: string;
  contactUsername?: string;
  contactDisplayName?: string;
  contactAvatarColor?: string;
  contactAvatarUrl?: string;
}

export interface Conversation {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl?: string;
  isVerified: boolean;
  lastMessage: string;
  lastMessageAt: string;
  unreadCount: number;
}

export interface Story {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl?: string;
  prompt: string;
  response: string;
  viewCount: number;
  isViewed: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface Report {
  id: string;
  targetType: 'user' | 'echo' | 'comment';
  targetId: string;
  reason: string;
  details?: string;
  createdAt: string;
}
