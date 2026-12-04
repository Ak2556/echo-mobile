import { FeedItem, User } from '../../types';

export const ONBOARDING_INTERESTS = [
  'AI',
  'Build in Public',
  'Design',
  'React Native',
  'Startups',
  'Productivity',
  'Writing',
  'Machine Learning',
] as const;

export const POSTING_INTENTS = [
  { key: 'chat', title: 'Start a conversation', subtitle: 'Ask AI something worth turning into a post later.' },
  { key: 'discover', title: 'Explore top posts', subtitle: 'See what strong public posts look like first.' },
  { key: 'post', title: 'Draft your first post', subtitle: 'Publish a thought or conversation right away.' },
] as const;

export const EDITORIAL_ACTIONS = [
  { key: 'clarify', label: 'Make clearer' },
  { key: 'shorten', label: 'Shorten' },
  { key: 'insight', label: 'Turn into insight' },
  { key: 'hook', label: 'Add hook' },
  { key: 'privacy', label: 'Remove private details' },
] as const;

export function normalizeTopic(topic: string) {
  return topic.replace(/^#/, '').trim();
}

export function titleCase(text: string) {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function inferTopics(item: Pick<FeedItem, 'hashtags' | 'prompt' | 'response'>): string[] {
  const tagTopics = (item.hashtags ?? []).map(normalizeTopic).filter(Boolean);
  if (tagTopics.length > 0) return [...new Set(tagTopics)].slice(0, 4);

  const source = `${item.prompt} ${item.response}`.toLowerCase();
  const keywords = [
    'ai',
    'react native',
    'design',
    'productivity',
    'machine learning',
    'startup',
    'crypto',
    'writing',
    'database',
    'video',
  ];
  return keywords.filter(keyword => source.includes(keyword)).map(titleCase).slice(0, 4);
}

export function buildEditorialTitle(prompt: string, response: string) {
  const trimmedPrompt = prompt.trim().replace(/[?.!]+$/, '');
  if (trimmedPrompt.length > 0 && trimmedPrompt.length <= 64) {
    return trimmedPrompt;
  }
  const firstSentence = response.trim().split(/(?<=[.!?])\s+/)[0] ?? '';
  const compact = firstSentence.trim();
  if (compact.length > 0) {
    return compact.slice(0, 70);
  }
  return 'Untitled post';
}

export function summarizeConversationContext(prompt: string, response: string) {
  const responsePreview = response.trim().slice(0, 120);
  if (!responsePreview) return 'Started from a direct chat with the assistant.';
  return `Started with "${prompt.trim().slice(0, 48)}" and refined into a public takeaway.`;
}

export function applyEditorialAction(action: string, text: string, prompt: string) {
  const trimmed = text.trim();
  if (!trimmed) return text;

  switch (action) {
    case 'clarify':
      return trimmed
        .replace(/\s+/g, ' ')
        .replace(/\bi\b/g, 'I')
        .replace(/^./, c => c.toUpperCase());
    case 'shorten': {
      const sentences = trimmed.split(/(?<=[.!?])\s+/).filter(Boolean);
      return sentences.slice(0, 2).join(' ').slice(0, 280);
    }
    case 'insight':
      return `Takeaway: ${trimmed}`;
    case 'hook':
      return `I asked the assistant "${prompt.trim().slice(0, 70)}" and this was the part worth sharing:\n\n${trimmed}`;
    case 'privacy':
      return trimmed
        .replace(/\b[\w.+-]+@[\w.-]+\.\w+\b/g, '[redacted email]')
        .replace(/\b\d{10,}\b/g, '[redacted number]');
    default:
      return text;
  }
}

/**
 * Required fields for publishing from the Share screen, in display order.
 * Returns the human-readable labels of whatever is still empty so the UI can
 * tell the user exactly what's missing instead of silently no-op'ing on Post.
 */
export function missingPublishFields(input: {
  prompt: string;
  title: string;
  response: string;
}): string[] {
  const missing: string[] = [];
  if (!input.prompt.trim()) missing.push('the original prompt');
  if (!input.title.trim()) missing.push('a title');
  if (!input.response.trim()) missing.push('the part worth sharing');
  return missing;
}

/** Joins missing-field labels into a natural-language list ("a, b and c"). */
export function formatMissingFields(missing: string[]): string {
  if (missing.length <= 1) return missing[0] ?? '';
  return `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
}

export function evaluatePublishChecklist(input: {
  title: string;
  response: string;
  authorNote: string;
}) {
  const title = input.title.trim();
  const response = input.response.trim();
  const authorNote = input.authorNote.trim();
  return {
    clarity: title.length >= 6 && response.length >= 80,
    relevance: title.length > 0 && (authorNote.length > 0 || response.length >= 120),
    privacy: !/\b[\w.+-]+@[\w.-]+\.\w+\b|\b\d{10,}\b/.test(`${title} ${response} ${authorNote}`),
    completeness: response.length >= 40,
  };
}

/**
 * The most-used topics in a feed, each with the first photo posted under it.
 *
 * The photo is what Explore's topic tile shows: a picture people actually
 * posted says what "Himachal" is about better than any icon could, and the tiles
 * stop looking alike (2026-11-27).
 */
export function deriveTopicFeed(feed: FeedItem[]): { topic: string; count: number; cover?: string; coverVideo?: string }[] {
  if (!Array.isArray(feed)) return [];
  const counts = new Map<string, number>();
  const photos = new Map<string, string[]>();
  const videos = new Map<string, string>();
  const remote = (uri?: string) => (uri && /^https?:\/\//i.test(uri) ? uri : undefined);
  feed.forEach(item => {
    const photo = remote(item.mediaUris?.[0]);
    const video = remote(item.videoUri);
    inferTopics(item).forEach(topic => {
      counts.set(topic, (counts.get(topic) ?? 0) + 1);
      if (photo) photos.set(topic, [...(photos.get(topic) ?? []), photo]);
      if (video && !videos.has(topic)) videos.set(topic, video);
    });
  });

  // One post often carries several tags, so its photo would cover all of them:
  // three tiles side by side wearing the same rose. Each photo covers one topic
  // at most; a topic left without one is drawn in type instead.
  const used = new Set<string>();
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([topic, count]) => {
      const cover = (photos.get(topic) ?? []).find(uri => !used.has(uri));
      if (cover) used.add(cover);
      // No photo: a frame from one of its videos, when that video is not
      // already standing in for another topic.
      const video = cover ? undefined : videos.get(topic);
      const coverVideo = video && !used.has(video) ? video : undefined;
      if (coverVideo) used.add(coverVideo);
      return { topic, count, cover, coverVideo };
    });
}

export function groupDiscovery(feed: FeedItem[], interests: string[], followingIds: string[]) {
  if (!Array.isArray(feed)) return { forYou: [], rising: [], conversationStarters: [], following: [] };
  const ranked = [...feed].sort((a, b) => (b.likes + b.repostCount + b.commentCount) - (a.likes + a.repostCount + a.commentCount));
  const forYou = ranked.filter(item => {
    const topics = inferTopics(item).map(topic => topic.toLowerCase());
    return interests.some(interest => topics.includes(interest.toLowerCase()));
  }).slice(0, 6);
  const rising = [...feed]
    .sort((a, b) => ((b.commentCount * 2) + b.repostCount + b.likes) - ((a.commentCount * 2) + a.repostCount + a.likes))
    .slice(0, 6);
  const conversationStarters = [...feed]
    .filter(item => item.postType === 'text' && item.prompt.length > 30)
    .slice(0, 6);
  const following = feed.filter(item => followingIds.includes(item.userId)).slice(0, 6);

  return { forYou, rising, conversationStarters, following };
}

export function buildCreatorProfile(user: Pick<User, 'displayName' | 'bio' | 'createdAt'>, feed: FeedItem[]) {
  const topics = deriveTopicFeed(feed).map(item => item.topic);
  const strongestTopic = topics[0] ?? 'AI conversations';
  const pinned = [...feed]
    .sort((a, b) => (b.likes + b.commentCount + b.repostCount) - (a.likes + a.commentCount + a.repostCount))
    .slice(0, 2);
  const series = [...new Set(feed.map(item => item.series).filter(Boolean) as string[])].slice(0, 3);
  const joinedYear = new Date(user.createdAt).getFullYear();

  return {
    headline: user.bio || `Sharing ideas about ${strongestTopic.toLowerCase()} on EchoX.`,
    topics: topics.slice(0, 5),
    pinned,
    series,
    joinedYear,
  };
}

export function buildSearchBuckets(feed: FeedItem[], users: User[], query: string) {
  const q = query.toLowerCase().trim();
  const topicMatches = deriveTopicFeed(feed).filter(item => item.topic.toLowerCase().includes(q));
  const userMatches = users.filter(user =>
    user.username.toLowerCase().includes(q) || user.displayName.toLowerCase().includes(q)
  );
  const echoMatches = feed.filter(item =>
    item.prompt.toLowerCase().includes(q) ||
    item.response.toLowerCase().includes(q) ||
    item.username.toLowerCase().includes(q) ||
    inferTopics(item).some(topic => topic.toLowerCase().includes(q))
  );
  const promptMatches = echoMatches.filter(item => item.prompt.toLowerCase().includes(q));
  const mediaMatches = echoMatches.filter(item => item.postType === 'photo' || item.postType === 'video');

  return { topicMatches, userMatches, echoMatches, promptMatches, mediaMatches };
}
