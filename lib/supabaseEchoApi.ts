import { supabase } from './supabase';
import type { MyRank } from './retention/ranks';
import { Platform } from 'react-native';
import { withTimeout } from './core/net';
import { createUsernameChecker } from './social/usernameCheck';
import * as FileSystem from 'expo-file-system/legacy';
import { FeedItem, Comment, EvolutionGroup, RemixTreeNode, PerspectiveCounts, PerspectiveType } from '../types';
import {
  mapEchoRowToFeedItem,
  SupabaseEchoRow,
  SupabaseProfileRow,
} from './feed/mapSupabaseEcho';
import { selectWithDiversity, type SelectableItem } from './feed/feedSelection';
import { withoutPlaceholderCaption } from './feed/placeholderCaption';
import { musicColumns, musicColumnsForUpdate, type PostMusicColumns } from './feed/postMusic';
import { interestRows } from './social/interestsSync';
import { captureException } from './core/monitoring';
import { editDirectMessage, insertDirectMessage, readDirectMessages, SEALED_COLUMNS, type DMKind, type SealedRow } from './e2ee/messages';
import type { Disclosure } from './e2ee/report';
import { computeDayStreak } from './retention/dailyStreak';
import { useAppStore } from '../store/useAppStore';
import { APP_LANGUAGES } from './i18n/languages';
import { localizeFeedItems } from './feed/feedTranslation';
import { WORKER_URL, dmMediaUrl, uploadUrlEndpoint, versionedAvatarUrl } from './routing/workerUrl';
import { downscaleForUpload, MAX_UPLOAD_EDGE } from './media/imageUploadPrep';
import { echoMediaPath } from './media/echoMediaKey';
import { MAX_POST_PHOTOS } from './media/composerMedia';
import { parseInsights, type MyInsights } from './insights/insights';

async function translateFeedItems(items: FeedItem[]): Promise<FeedItem[]> {
  const contentLanguage = useAppStore.getState().contentLanguage;
  if (!contentLanguage || contentLanguage === 'English') return items;

  const langMatch = APP_LANGUAGES.find(l => l.englishName === contentLanguage);
  if (!langMatch || langMatch.code === 'en') return items;

  // Never waits for the model. Texts translated before come back translated; the
  // rest are English now and are swapped in when a background batch lands (see
  // lib/feed/feedTranslation.ts and the listener in app/_layout.tsx). Awaiting the
  // edge function here held every feed page for its round trip plus Gemini's time.
  return localizeFeedItems(items, { code: langMatch.code, englishName: langMatch.englishName });
}

// Escape PostgREST filter special characters before interpolating into .or() strings.
// Prevents filter injection where a crafted query like "x%,id.neq.y" alters the filter shape.
function escPg(q: string): string { return q.replace(/[%_\\]/g, '\\$&'); }

// Storage helpers
export type LocalImageUpload = {
  uri: string;
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  /** Pixel size from the picker; the composer preview uses it for the real shape. */
  width?: number | null;
  height?: number | null;
  /** What the photo shows, for people who cannot see it. Read aloud by a screen reader. */
  alt?: string | null;
};

export type LocalVideoUpload = {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
};

type UploadableImage = string | LocalImageUpload;
type UploadableVideo = string | LocalVideoUpload;

const ALLOWED_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']);
const ALLOWED_IMAGE_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const ALLOWED_VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm']);
const ALLOWED_VIDEO_CONTENT_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v', 'video/webm']);
const DM_MEDIA_BUCKET = 'dm-media';
import { NOTIFICATIONS_PAGE_SIZE } from './notifications/paging';
import type { PresenceRow } from './social/presenceCore';

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/[\r\n=]/g, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;

  for (let i = 0; i < clean.length; i++) {
    const value = chars.indexOf(clean[i]);
    if (value === -1) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >> bits) & 0xff;
    }
  }

  return bytes.slice(0, index).buffer;
}

function imageExtension(image: UploadableImage): string {
  if (typeof image !== 'string') {
    const mimeExt = image.mimeType?.split('/')[1]?.toLowerCase();
    if (mimeExt) return mimeExt === 'jpeg' ? 'jpg' : mimeExt;
    const fileExt = image.fileName?.split('.').pop()?.toLowerCase();
    if (fileExt) return fileExt;
  }

  const uri = typeof image === 'string' ? image : image.uri;
  return uri.split('?')[0].split('.').pop()?.toLowerCase() || 'jpg';
}

function imageContentType(image: UploadableImage): string {
  if (typeof image !== 'string' && image.mimeType) return image.mimeType;
  const ext = imageExtension(image);
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'heic' || ext === 'heif') return 'image/heic';
  return 'image/jpeg';
}

function assertImageUploadAllowed(image: UploadableImage): { ext: string; contentType: string } {
  const ext = imageExtension(image);
  const contentType = imageContentType(image).toLowerCase();

  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext) || !ALLOWED_IMAGE_CONTENT_TYPES.has(contentType)) {
    throw new Error('Unsupported image type. Use JPG, PNG, WebP, HEIC, or HEIF.');
  }

  return { ext: ext === 'jpeg' ? 'jpg' : ext, contentType };
}

/**
 * Validate a picked image, then downscale it for upload.
 *
 * Validation runs on the original, so a type the app rejects cannot slip
 * through by being re-encoded as JPEG.
 */
async function prepareImageUpload(
  picked: UploadableImage,
  maxEdge: number,
  options: { square?: boolean } = {},
): Promise<{ image: UploadableImage; ext: string; contentType: string }> {
  const original = assertImageUploadAllowed(picked);
  const resized = await downscaleForUpload(typeof picked === 'string' ? picked : picked.uri, maxEdge, options);
  if (!resized) return { image: picked, ...original };
  return { image: { uri: resized, mimeType: 'image/jpeg' }, ext: 'jpg', contentType: 'image/jpeg' };
}

function dmMediaPathFromStoredValue(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) return value.replace(/^\/+/, '');

  try {
    const parsed = new URL(value);
    const marker = `/storage/v1/object/public/${DM_MEDIA_BUCKET}/`;
    const idx = parsed.pathname.indexOf(marker);
    if (idx >= 0) {
      return decodeURIComponent(parsed.pathname.slice(idx + marker.length));
    }

    const signedMarker = `/storage/v1/object/sign/${DM_MEDIA_BUCKET}/`;
    const signedIdx = parsed.pathname.indexOf(signedMarker);
    if (signedIdx >= 0) {
      return decodeURIComponent(parsed.pathname.slice(signedIdx + signedMarker.length));
    }
  } catch {
    return value;
  }

  return value;
}

async function signedDmMediaUrl(value: string | null | undefined): Promise<string | null> {
  const path = dmMediaPathFromStoredValue(value);
  if (!path) return null;

  // We are using a Cloudflare worker to securely serve dm-media files.
  // Ideally, the JWT would be sent in a cookie or header for this image request.
  // For standard <Image source={{uri}}/> we can pass headers.
  return dmMediaUrl(path);
}

function normalizeImageContentType(input: string | null | undefined): string {
  const contentType = (input || 'image/jpeg').toLowerCase();
  if (contentType === 'image/jpg') return 'image/jpeg';
  return ALLOWED_IMAGE_CONTENT_TYPES.has(contentType) ? contentType : 'image/jpeg';
}

function imageExtFromContentType(contentType: string): string {
  const ext = contentType.split('/')[1] || 'jpeg';
  return ext === 'jpeg' ? 'jpg' : ext;
}

async function imageUploadBody(image: UploadableImage): Promise<Blob | ArrayBuffer> {
  const uri = typeof image === 'string' ? image : image.uri;
  if (!/^https?:\/\//i.test(uri)) {
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return base64ToArrayBuffer(base64);
  }

  const response = await fetch(uri);
  return response.blob();
}

/**
 * Upload DM media to R2 through the worker.
 *
 * DM attachments used to go to Supabase Storage while `signedDmMediaUrl` handed
 * the client a worker URL backed by R2 — two different stores, so every DM image
 * and voice note read 404'd. R2 is also the only store `delete-account` purges,
 * so media written anywhere else outlives the account that produced it.
 *
 * Works on web and native: FileSystem.uploadAsync has no web implementation, so
 * the browser path PUTs a blob instead.
 */
async function uploadDmMediaToR2(uri: string, path: string, contentType: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('No session');

  const res = await fetch(uploadUrlEndpoint(DM_MEDIA_BUCKET, path), {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (!res.ok) throw new Error(`Could not create upload URL (${res.status})`);
  const { signedUrl } = await res.json();
  if (!signedUrl) throw new Error('Upload URL was missing from the response');

  if (Platform.OS === 'web') {
    const body = await (await fetch(uri)).blob();
    const put = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body,
    });
    if (!put.ok) throw new Error(`Upload failed (${put.status})`);
    return;
  }

  const result = await FileSystem.uploadAsync(signedUrl, uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
    headers: { 'content-type': contentType },
  });
  if (result.status < 200 || result.status >= 300) {
    throw new Error(result.body || `Upload failed (${result.status})`);
  }
}

/** Remove an orphaned DM object after the message row failed to insert. */
async function deleteDmMediaFromR2(path: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  await fetch(
    `${WORKER_URL}/object?bucket=${DM_MEDIA_BUCKET}&path=${encodeURIComponent(path)}`,
    { method: 'DELETE', headers: { Authorization: `Bearer ${session.access_token}` } },
  ).catch(() => undefined);
}

async function uploadLocalFileWithSignedUrl(
  uri: string,
  path: string,
  contentType: string,
  bucket: string = 'echo-media'
): Promise<void> {
  const { data: signed, error: signedError } = await supabase.storage
    .from(bucket)
    .createSignedUploadUrl(path);
  if (signedError) throw signedError;

  const result = await FileSystem.uploadAsync(signed.signedUrl, uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
    headers: {
      'cache-control': 'max-age=31536000',
      'content-type': contentType,
    },
  });

  if (result.status < 200 || result.status >= 300) {
    if (result.status === 413 || /payload too large|maximum allowed size/i.test(result.body)) {
      throw new Error('This file is larger than your Supabase project Storage limit. Raise Storage > Settings > Global file size limit, then try again.');
    }
    throw new Error(result.body || `Media upload failed (${result.status})`);
  }
}

function videoExtension(video: UploadableVideo): string {
  if (typeof video !== 'string') {
    const mime = video.mimeType?.toLowerCase();
    if (mime === 'video/mp4') return 'mp4';
    if (mime === 'video/quicktime') return 'mov';
    if (mime === 'video/x-m4v') return 'm4v';
    if (mime === 'video/webm') return 'webm';
    const mimeExt = mime?.split('/')[1]?.toLowerCase();
    if (mimeExt) return mimeExt === 'quicktime' ? 'mov' : mimeExt.replace(/^x-/, '');
    const fileExt = video.fileName?.split('.').pop()?.toLowerCase();
    if (fileExt) return fileExt.replace(/^x-/, '');
  }

  const uri = typeof video === 'string' ? video : video.uri;
  return (uri.split('?')[0].split('.').pop()?.toLowerCase() || 'mp4').replace(/^x-/, '');
}

function videoContentType(video: UploadableVideo): string {
  if (typeof video !== 'string' && video.mimeType) return video.mimeType;
  const ext = videoExtension(video);
  if (ext === 'mov' || ext === 'qt') return 'video/quicktime';
  if (ext === 'm4v') return 'video/x-m4v';
  if (ext === 'webm') return 'video/webm';
  return 'video/mp4';
}

function assertVideoUploadAllowed(video: UploadableVideo): { ext: string; contentType: string } {
  const ext = videoExtension(video);
  const contentType = videoContentType(video).toLowerCase();

  if (!ALLOWED_VIDEO_EXTENSIONS.has(ext) || !ALLOWED_VIDEO_CONTENT_TYPES.has(contentType)) {
    throw new Error('Unsupported video type. Use MP4, MOV, M4V, or WebM.');
  }

  return { ext, contentType };
}

export async function uploadAvatar(picked: UploadableImage): Promise<string> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  await checkRemoteAppRateLimit('avatar_upload_hour', 10, 3600);

  const { image, ext, contentType } = await prepareImageUpload(picked, MAX_UPLOAD_EDGE.avatar, { square: true });
  const path = `${uid}/avatar.${ext}`;

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('No session');

  const workerRes = await fetch(uploadUrlEndpoint('avatars', path), {
    headers: { 'Authorization': `Bearer ${session.access_token}` }
  });
  if (!workerRes.ok) throw new Error(`Could not create upload URL (${workerRes.status})`);
  const { signedUrl, publicUrl } = await workerRes.json();

  const body = await imageUploadBody(image);

  const response = await fetch(signedUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
    },
    body: body,
  });

  if (!response.ok) throw new Error(`Avatar upload failed (${response.status})`);

  // `path` is a fixed key, so publicUrl is byte-identical to the one this
  // profile already had. Returned bare, a viewer holding the previous image
  // has no way to know it is stale. Stamped, the new picture is a new URL.
  return versionedAvatarUrl(publicUrl);
}

export async function uploadEchoImages(images: UploadableImage[]): Promise<string[]> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  await checkRemoteAppRateLimit('echo_image_upload_hour', 60, 3600);

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('No session');

  const urls: string[] = [];
  // Since we upload directly to S3 via presigned URLs, if one fails, we can't easily
  // delete the others without another worker endpoint. But R2 is cheap, orphaned files are okay.
  // The same limit the composer counts to, so a photo it lets you add is a photo that is posted.
  for (let i = 0; i < Math.min(images.length, MAX_POST_PHOTOS); i++) {
    const { image, ext, contentType } = await prepareImageUpload(images[i], MAX_UPLOAD_EDGE.post);
    const path = echoMediaPath(uid, i, ext);

    const uri = typeof image === 'string' ? image : image.uri;

    const workerRes = await fetch(uploadUrlEndpoint('echo-media', path), {
      headers: { 'Authorization': `Bearer ${session.access_token}` }
    });
    // Without this the error body destructures to `undefined`, and the upload
    // proceeds to FileSystem.uploadAsync(undefined, …) — a native call with no
    // URL — or pushes an undefined publicUrl into the post.
    if (!workerRes.ok) throw new Error(`Could not create upload URL (${workerRes.status})`);
    const { signedUrl, publicUrl } = await workerRes.json();

    if (/^https?:\/\//i.test(uri)) {
      const body = await imageUploadBody(image);
      const putRes = await fetch(signedUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: body,
      });
      if (!putRes.ok) throw new Error(`Image upload failed (${putRes.status})`);
    } else {
      const result = await FileSystem.uploadAsync(signedUrl, uri, {
        httpMethod: 'PUT',
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
        headers: { 'content-type': contentType },
      });
      if (result.status < 200 || result.status >= 300) {
        throw new Error(`Image upload failed (${result.status})`);
      }
    }
    
    urls.push(publicUrl);
  }
  return urls;
}

export async function uploadEchoVideo(video: UploadableVideo): Promise<string> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  await checkRemoteAppRateLimit('echo_video_upload_hour', 10, 3600);

  const uri = typeof video === 'string' ? video : video.uri;
  const { ext, contentType } = assertVideoUploadAllowed(video);
  const path = echoMediaPath(uid, 'video', ext);

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('No session');

  const workerRes = await fetch(uploadUrlEndpoint('echo-media', path), {
    headers: { 'Authorization': `Bearer ${session.access_token}` }
  });
  if (!workerRes.ok) throw new Error(`Could not create upload URL (${workerRes.status})`);
  const { signedUrl, publicUrl } = await workerRes.json();

  if (/^https?:\/\//i.test(uri)) {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`Could not fetch video (${response.status})`);
    
    const putRes = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: await response.blob(),
    });
    if (!putRes.ok) throw new Error(`Video upload failed (${putRes.status})`);
  } else {
    const result = await FileSystem.uploadAsync(signedUrl, uri, {
      httpMethod: 'PUT',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
      headers: { 'content-type': contentType },
    });
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`Video upload failed (${result.status})`);
    }
  }

  return publicUrl;
}

// Profile select helper
const PROFILE_SELECT = 'id, username, display_name, bio, avatar_color, avatar_url, is_verified, created_at, follower_count, mood, mood_expires_at, pronouns, pinned_echo_id, is_moderator, is_private, dm_privacy, activity_status, online_status, read_receipts, sensitive_content_filter, personalized_notifications, allow_downloads';
const ECHO_SELECT = 'id, author_id, title, prompt, response, likes_count, comment_count, repost_count, view_count, created_at, media_urls, quoted_echo_id, parent_echo_id, remix_root_id, remix_count, perspective_type, perspective_note, source_url, source_conversation_id, thoughtfulness_score, mind_blown_count, taking_notes_count, agree_count, disagree_count, co_author_id, co_author_response, post_type, hls_url, music_title, music_artist, music_url';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeProfileIdentifier(identifier: string): string {
  return identifier.trim().replace(/^@/, '');
}

async function resolveProfileId(identifier: string): Promise<string> {
  const normalized = normalizeProfileIdentifier(identifier);
  if (UUID_RE.test(normalized)) return normalized;

  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .eq('username', normalized)
    .maybeSingle();
  if (error) throw error;
  if (!data?.id) throw new Error('User not found');
  return data.id as string;
}

/** The message thrown when a call needs a session and the client has none. */
export const NOT_SIGNED_IN = 'Not signed in';

export async function getSessionUserId(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user?.id ?? null;
}

/**
 * Records a negative signal so the personalized ranker stops surfacing this
 * echo, or this author, for the current user. Best-effort: a failure here must
 * never block the UI gesture that triggered it.
 */
export async function markNotInterested(
  target: { echoId: string } | { authorId: string },
): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;

  const row: { user_id: string; echo_id: string | null; author_id: string | null } = 'echoId' in target
    ? { user_id: uid, echo_id: target.echoId, author_id: null }
    : { user_id: uid, echo_id: null, author_id: target.authorId };

  const { error } = await supabase.from('user_not_interested').insert(row);
  // Unique-violation means it is already recorded; nothing to do.
  if (error && error.code !== '23505') {
    captureException(error, { tags: { source: 'mark_not_interested' } });
  }
}

async function checkRemoteAppRateLimit(action: string, limit: number, windowSeconds: number): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.rpc('check_app_rate_limit', {
    p_action: action,
    p_limit: limit,
    p_window_seconds: windowSeconds,
    p_user_id: uid,
  });
  if (error) {
    throw new Error('Rate limit reached. Try again later.');
  }
}

export async function fetchRemoteBookmarkedFeed(): Promise<FeedItem[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data: bms, error: e0 } = await supabase
    .from('echo_bookmarks')
    .select('echo_id')
    .eq('user_id', uid);
  if (e0) throw e0;
  const ids = (bms || []).map((r: { echo_id: string }) => r.echo_id);
  if (!ids.length) return [];

  const { data: echoes, error: e1 } = await supabase
    .from('public_echoes')
    .select(ECHO_SELECT)
    .in('id', ids);
  if (e1) throw e1;
  const rows = (echoes || []) as SupabaseEchoRow[];
  if (!rows.length) return [];

  // Profiles, likes and reposts depend only on the rows above, so they go out together (they were
  // two more rounds in a row after the bookmarks and the echoes), and likes are scoped to these
  // echoes instead of returning every like the viewer ever made.
  const authorIds = [...new Set(rows.map(r => r.author_id))];
  const [profilesRes, { data: likeRows }, { data: repostRows }] = await Promise.all([
    supabase.from('profiles').select(PROFILE_SELECT).in('id', authorIds),
    supabase.from('echo_likes').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).in('echo_id', ids),
  ]);
  if (profilesRes.error) throw profilesRes.error;
  const profileById = new Map((profilesRes.data as SupabaseProfileRow[] || []).map(p => [p.id, p]));
  const liked = new Set((likeRows || []).map((r: { echo_id: string }) => r.echo_id));
  const bookmarked = new Set(ids);
  const reposted = new Set((repostRows || []).map((r: { echo_id: string }) => r.echo_id));

  return await translateFeedItems(rows.map(echo =>
    mapEchoRowToFeedItem(echo, profileById.get(echo.author_id), liked, bookmarked, reposted)
  ));
}

type EchoMusicRow = Pick<SupabaseEchoRow, 'id'> & PostMusicColumns;

/**
 * The song on each of these echoes. The feed RPCs (get_ranked_feed,
 * get_personal_feed, get_semantic_feed) return a fixed column list without the
 * music columns, and changing a function's return columns means dropping and
 * recreating it by hand in production. One small query per page, run beside
 * the like/bookmark/repost reads, carries the song instead. Only rows that have
 * one come back.
 */
async function fetchEchoMusic(ids: string[]): Promise<Map<string, EchoMusicRow>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase
    .from('public_echoes')
    .select('id, music_title, music_artist, music_url')
    .in('id', ids)
    .not('music_title', 'is', null);
  // The song is decoration: failing to read it must not cost the page its posts.
  if (error || !data) return new Map();
  return new Map((data as EchoMusicRow[]).map(row => [row.id, row]));
}

function withEchoMusic<T extends { id: string }>(row: T, music: Map<string, EchoMusicRow>): T {
  const song = music.get(row.id);
  return song ? { ...row, ...song } : row;
}

// Ranked feed (server-scored)
// Row shape returned by the get_ranked_feed RPC (echo + profile joined).
type RankedFeedRow = SupabaseEchoRow & SupabaseProfileRow & { rank_score: number };

export type RankedFeedCursor = { score: number; id: string } | undefined;

/**
 * How many approved echoes were published after `sinceIso`, other than the viewer's own. Drives the
 * "N new echoes" pill on Home. A head request with an exact count, so no rows travel; it is served by
 * idx_public_echoes_check_content (check_content, created_at desc). Row-level security still decides
 * what the viewer may see, so a private author's posts are not counted for a non-follower.
 */
export async function fetchNewEchoCount(sinceIso: string, excludeAuthorId?: string): Promise<number> {
  let q = supabase
    .from('public_echoes')
    .select('id', { count: 'exact', head: true })
    .eq('check_content', true)
    .gt('created_at', sinceIso);
  if (excludeAuthorId) q = q.neq('author_id', excludeAuthorId);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

export async function fetchRankedFeed(options: {
  limit?: number;
  gravity?: number;
  cursor?: RankedFeedCursor;
  followingOnly?: boolean;
} = {}): Promise<FeedItem[]> {
  const uid = await getSessionUserId();

  const { data, error } = await supabase.rpc('get_ranked_feed', {
    p_user_id: uid ?? null,
    p_limit: options.limit ?? 50,
    p_gravity: options.gravity ?? 1.8,
    p_cursor_score: options.cursor?.score ?? null,
    p_cursor_id: options.cursor?.id ?? null,
    p_following_only: options.followingOnly ?? false,
  });

  if (error) throw error;

  const rows = (data ?? []) as RankedFeedRow[];
  if (rows.length === 0) return [];

  // Profile data is already joined — build the Map directly.
  const profileById = new Map<string, SupabaseProfileRow>(
    rows.map(r => [r.author_id, {
      id: r.author_id,
      username: r.username,
      display_name: r.display_name,
      bio: r.bio,
      avatar_color: r.avatar_color,
      avatar_url: r.avatar_url,
      is_verified: r.is_verified,
      created_at: '',
      follower_count: r.follower_count,
    }])
  );

  // Fetch per-user engagement state in parallel (3 reads, all filtered to current page).
  let liked = new Set<string>();
  let bookmarked = new Set<string>();
  let reposted = new Set<string>();

  const ids = rows.map(r => r.id);
  const musicP = fetchEchoMusic(ids);
  if (uid) {
    const [{ data: likeRows }, { data: bmRows }, { data: repostRows }] = await Promise.all([
      supabase.from('echo_likes').select('echo_id').eq('user_id', uid).in('echo_id', ids),
      supabase.from('echo_bookmarks').select('echo_id').eq('user_id', uid).in('echo_id', ids),
      supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    ]);
    liked = new Set((likeRows ?? []).map((r: { echo_id: string }) => r.echo_id));
    bookmarked = new Set((bmRows ?? []).map((r: { echo_id: string }) => r.echo_id));
    reposted = new Set((repostRows ?? []).map((r: { echo_id: string }) => r.echo_id));
  }
  const music = await musicP;

  return await translateFeedItems(rows.map(row =>
    mapEchoRowToFeedItem(
      withEchoMusic({ ...row, rank_score: row.rank_score } as SupabaseEchoRow, music),
      profileById.get(row.author_id),
      liked, bookmarked, reposted
    )
  ));
}

export async function fetchRemoteFeed(
  options: { limit?: number; cursor?: string; postType?: string } = {}
): Promise<FeedItem[]> {
  const uid = await getSessionUserId();

  let query = supabase
    .from('public_echoes')
    .select(ECHO_SELECT)
    // moderation gate: mirror get_ranked_feed / get_semantic_feed so the
    // chronological fallback never surfaces unmoderated content.
    .eq('check_content', true)
    .order('created_at', { ascending: false })
    .limit(options.limit ?? 50);

  // public_echoes has no video_uri column — filtering on one made PostgREST
  // reject the whole request with 42703, so the Flow tab threw instead of
  // rendering. A post that carries video but is typed otherwise is a data
  // problem and is corrected at write time, not worked around here.
  if (options.postType) {
    query = query.eq('post_type', options.postType);
  }

  if (options.cursor) {
    query = query.lt('created_at', options.cursor);
  }

  const { data: echoes, error: e1 } = await query;

  if (e1) throw e1;
  const rows = (echoes || []) as SupabaseEchoRow[];
  if (rows.length === 0) return [];

  const authorIds = [
    ...new Set([
      ...rows.map(r => r.author_id),
      ...rows.map(r => r.co_author_id).filter(Boolean) as string[],
    ]),
  ];
  // The author profiles and the viewer's own likes, bookmarks, reposts and reactions all need
  // only this page's rows, so they go out together. The profiles used to be a round trip of
  // their own before the engagement reads (three in a row, measured on a device 2026-12-03:
  // page 0.85 s, profiles 0.33 s, engagement 0.58 s). Likes, bookmarks and reposts were also
  // not limited to this page, so each returned every row the viewer ever made (PostgREST cuts
  // that at 1000, which would silently drop hearts past it). Scope them to the page's ids
  // like fetchRankedFeed does.
  const ids = rows.map(r => r.id);
  const [profilesRes, engagement] = await Promise.all([
    supabase.from('profiles').select(PROFILE_SELECT).in('id', authorIds),
    uid
      ? Promise.allSettled([
          supabase.from('echo_likes').select('echo_id').eq('user_id', uid).in('echo_id', ids),
          supabase.from('echo_bookmarks').select('echo_id').eq('user_id', uid).in('echo_id', ids),
          supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).in('echo_id', ids),
          // Knowledge reactions the current viewer gave to anything in this feed.
          supabase.from('echo_reactions').select('echo_id, reaction').eq('user_id', uid).in('echo_id', ids),
        ])
      : Promise.resolve(null),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  const profileById = new Map((profilesRes.data as SupabaseProfileRow[] || []).map(p => [p.id, p]));

  let liked = new Set<string>();
  let bookmarked = new Set<string>();
  if (engagement) {
    const [likesRes, bmRes, repostRes, reactionsRes] = engagement;
    liked = new Set((likesRes.status === 'fulfilled' ? likesRes.value.data ?? [] : []).map((r: { echo_id: string }) => r.echo_id));
    bookmarked = new Set((bmRes.status === 'fulfilled' ? bmRes.value.data ?? [] : []).map((r: { echo_id: string }) => r.echo_id));
    const reposted = new Set((repostRes.status === 'fulfilled' ? repostRes.value.data ?? [] : []).map((r: { echo_id: string }) => r.echo_id));
    const reactionMap = new Map<string, import('../types').EchoReaction[]>();
    if (reactionsRes.status === 'fulfilled') {
      for (const r of reactionsRes.value.data ?? []) {
        const list = reactionMap.get(r.echo_id) ?? [];
        list.push(r.reaction as import('../types').EchoReaction);
        reactionMap.set(r.echo_id, list);
      }
    }
    return await translateFeedItems(rows.map(echo =>
      mapEchoRowToFeedItem(echo, profileById.get(echo.author_id), liked, bookmarked, reposted, reactionMap.get(echo.id), echo.co_author_id ? profileById.get(echo.co_author_id) : undefined),
    ));
  }

  const emptyReposted = new Set<string>();
  return await translateFeedItems(rows.map(echo =>
    mapEchoRowToFeedItem(echo, profileById.get(echo.author_id), liked, bookmarked, emptyReposted, undefined, echo.co_author_id ? profileById.get(echo.co_author_id) : undefined)
  ));
}

export async function insertRemoteEcho(params: {
  /** Optional client-generated id → makes publish idempotent (safe retry). */
  id?: string;
  authorId: string;
  prompt: string;
  response: string;
  title?: string;
  mediaUrls?: string[];
  quotedEchoId?: string;
  parentEchoId?: string;
  perspectiveType?: PerspectiveType;
  perspectiveNote?: string;
  sourceUrl?: string;
  sourceConversationId?: string;
  conversationSnapshot?: { role: 'user' | 'assistant'; content: string }[];
  coAuthorId?: string;
  coAuthorResponse?: string;
  postType?: string;
  /** One description per photo, aligned with mediaUrls; empty strings mean none. */
  mediaAlt?: string[];
  /** The song on the post. The composer always sent these; until now they were dropped here. */
  musicTitle?: string;
  musicArtist?: string;
  musicUrl?: string;
}): Promise<SupabaseEchoRow> {
  const music = musicColumns(params);
  const title =
    params.title?.trim() ||
    (params.prompt.trim().slice(0, 80) + (params.prompt.length > 80 ? '…' : ''));
  const { data, error } = await withTimeout((async () => await supabase
    .from('public_echoes')
    .insert({
      ...(params.id ? { id: params.id } : {}),
      author_id: params.authorId,
      title,
      prompt: params.prompt,
      response: params.response,
      ...(params.postType && params.postType !== 'text' ? { post_type: params.postType } : {}),
      ...(params.mediaUrls?.length ? { media_urls: params.mediaUrls } : {}),
      ...(params.mediaAlt?.some(a => a.trim()) ? { media_alt: params.mediaAlt.map(a => a.trim()) } : {}),
      ...(params.quotedEchoId ? { quoted_echo_id: params.quotedEchoId } : {}),
      ...(params.parentEchoId ? { parent_echo_id: params.parentEchoId } : {}),
      ...(params.perspectiveType ? { perspective_type: params.perspectiveType } : {}),
      ...(params.perspectiveNote?.trim() ? { perspective_note: params.perspectiveNote.trim() } : {}),
      ...(params.sourceUrl?.trim() ? { source_url: params.sourceUrl.trim() } : {}),
      ...(params.sourceConversationId ? { source_conversation_id: params.sourceConversationId } : {}),
      ...(params.conversationSnapshot?.length ? { conversation_snapshot: params.conversationSnapshot } : {}),
      ...(params.coAuthorId ? { co_author_id: params.coAuthorId } : {}),
      ...(params.coAuthorResponse?.trim() ? { co_author_response: params.coAuthorResponse.trim() } : {}),
      ...(music ?? {}),
    })
    .select(ECHO_SELECT)
    .single())(), 20000, 'publish');
  let row: SupabaseEchoRow;
  if (error) {
    // Idempotent publish: a duplicate id means a prior attempt already wrote the
    // row (but the ack was lost). Treat it as success, not a failure/duplicate.
    if (params.id && (error as { code?: string }).code === '23505') {
      const existing = await supabase.from('public_echoes').select(ECHO_SELECT).eq('id', params.id).single();
      if (existing.error || !existing.data) throw error;
      row = existing.data as SupabaseEchoRow;
    } else {
      throw error;
    }
  } else {
    row = data as SupabaseEchoRow;
  }
  // Moderation and embedding run server-side: moderate_new_echo enqueues a
  // durable job for this row in the insert's own transaction, and the worker
  // retries it until it has a verdict (supabase/functions/worker). The client
  // used to re-drive it ten seconds later, which only spent the AI quota twice.
  // Insert any @-mentions found in prompt + response. Best-effort; doesn't block.
  const usernames = parseMentions(`${params.prompt} ${params.response}`);
  if (usernames.length) {
    insertEchoMentions(row.id, usernames).catch(() => undefined);
  }
  // Update local progression counters without blocking the publish flow.
  bumpQuestProgress('daily_post').catch(() => undefined);
  if (usernames.length) {
    bumpQuestProgress('weekly_mention', usernames.length).catch(() => undefined);
  }
  // First-echo badge — award once; idempotent via PK on (user_id, badge_id).
  awardBadge('first_echo').catch(() => undefined);
  return row;
}

export async function fetchRemoteEchoById(echoId: string): Promise<FeedItem | null> {
  const uid = await getSessionUserId();
  const { data: echo, error } = await supabase
    .from('public_echoes')
    .select(ECHO_SELECT)
    .eq('id', echoId)
    .single();
  if (error) {
    if ((error as { code?: string }).code === 'PGRST116') return null;
    throw error;
  }
  if (!echo) return null;
  const row = echo as SupabaseEchoRow;
  // The author and the viewer's like, bookmark and repost all need only this row, so one round, not two.
  const [{ data: profile }, engagement] = await Promise.all([
    supabase.from('profiles').select(PROFILE_SELECT).eq('id', row.author_id).single(),
    uid
      ? Promise.all([
          supabase.from('echo_likes').select('echo_id').eq('user_id', uid).eq('echo_id', row.id).maybeSingle(),
          supabase.from('echo_bookmarks').select('echo_id').eq('user_id', uid).eq('echo_id', row.id).maybeSingle(),
          supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).eq('echo_id', row.id).maybeSingle(),
        ])
      : Promise.resolve(null),
  ]);
  let liked = new Set<string>();
  let bookmarked = new Set<string>();
  let reposted = new Set<string>();
  if (engagement) {
    const [{ data: likeRow }, { data: bmRow }, { data: rpRow }] = engagement;
    if (likeRow) liked = new Set([row.id]);
    if (bmRow) bookmarked = new Set([row.id]);
    if (rpRow) reposted = new Set([row.id]);
  }
  return (await translateFeedItems([mapEchoRowToFeedItem(row, profile as SupabaseProfileRow | undefined, liked, bookmarked, reposted)]))[0] ?? null;
}

/**
 * Fetches the multi-turn snapshot a published echo was forged from. Returns
 * an empty array if the echo was published before snapshots existed.
 */
export async function fetchEchoConversationSnapshot(
  echoId: string
): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
  const { data, error } = await supabase
    .from('public_echoes')
    .select('conversation_snapshot, prompt, response')
    .eq('id', echoId)
    .single();
  if (error) throw error;
  const snapshot = (data?.conversation_snapshot as { role: 'user' | 'assistant'; content: string }[] | null) ?? null;
  if (snapshot && Array.isArray(snapshot) && snapshot.length > 0) return snapshot;
  // Fallback: synthesize a two-message snapshot from prompt/response.
  const prompt = (data?.prompt as string | undefined) ?? '';
  const response = (data?.response as string | undefined) ?? '';
  return [
    { role: 'user', content: prompt },
    { role: 'assistant', content: response },
  ];
}

// Semantic feed + similar echoes (For You / "more like this" rail)
type SemanticFeedRow = SupabaseEchoRow & SupabaseProfileRow & { distance: number };

export async function fetchSemanticFeed(limit = 30): Promise<FeedItem[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase.rpc('get_semantic_feed', {
    p_user_id: uid,
    p_limit: limit,
  });
  if (error) throw error;
  const rows = (data ?? []) as SemanticFeedRow[];
  if (rows.length === 0) return [];

  const profileById = new Map<string, SupabaseProfileRow>(
    rows.map(r => [r.author_id, {
      id: r.author_id,
      username: r.username,
      display_name: r.display_name,
      bio: r.bio,
      avatar_color: r.avatar_color,
      avatar_url: r.avatar_url,
      is_verified: r.is_verified,
      created_at: '',
      follower_count: r.follower_count,
    }])
  );

  const ids = rows.map(r => r.id);
  const [{ data: likeRows }, { data: bmRows }, { data: rpRows }, music] = await Promise.all([
    supabase.from('echo_likes').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    supabase.from('echo_bookmarks').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    fetchEchoMusic(ids),
  ]);
  const liked = new Set((likeRows ?? []).map((r: { echo_id: string }) => r.echo_id));
  const bookmarked = new Set((bmRows ?? []).map((r: { echo_id: string }) => r.echo_id));
  const reposted = new Set((rpRows ?? []).map((r: { echo_id: string }) => r.echo_id));

  return await translateFeedItems(rows.map(row =>
    mapEchoRowToFeedItem(withEchoMusic(row as SupabaseEchoRow, music), profileById.get(row.author_id), liked, bookmarked, reposted)
  ));
}

// get_personal_feed returns the ranked-feed columns plus the candidate
// source. 'reseen' is a backfilled already-seen echo used when the unseen
// pool runs dry; 'ranked' means the whole page came from the non-personalized
// fallback because the viewer couldn't be profiled (under-18 or unknown age).
type PersonalFeedRow = RankedFeedRow & {
  source: 'follow' | 'semantic' | 'trending' | 'exploration' | 'reseen' | 'ranked';
};

/**
 * Personalized For You feed. The RPC already falls back server-side to the
 * ranked feed for users who cannot be profiled, so callers never need to
 * branch on consent — the client-side try/catch around this call only needs
 * to cover RPC failure.
 */
export async function fetchPersonalFeed(options: {
  limit?: number;
  cursor?: RankedFeedCursor;
  sessionSeed?: number;
} = {}): Promise<FeedItem[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];

  const limit = options.limit ?? 20;
  const { data, error } = await supabase.rpc('get_personal_feed', {
    p_user_id: uid,
    p_limit: limit,
    p_cursor_score: options.cursor?.score ?? null,
    p_cursor_id: options.cursor?.id ?? null,
    p_session_seed: options.sessionSeed ?? 0,
  });

  if (error) throw error;

  const overFetched = (data ?? []) as PersonalFeedRow[];
  if (overFetched.length === 0) return [];

  // Stage-0 fallback: the viewer couldn't be profiled (no DOB today — every
  // current user), so get_personal_feed already ran get_ranked_feed and
  // returned exactly `limit` rows, every one tagged 'ranked'. That ordering
  // and limit are final — running the diversity trim over it anyway drops
  // rows the fallback never over-fetched replacements for, producing a short
  // page that ends the feed after one screen for 100% of today's users.
  const isFallback = overFetched.every(r => r.source === 'ranked');

  let rows: PersonalFeedRow[];
  let cursor: { score: number; id: string } | undefined;

  if (isFallback) {
    rows = overFetched;
    const last = rows[rows.length - 1];
    cursor = last ? { score: last.rank_score, id: last.id } : undefined;
  } else {
    // The RPC over-fetches (up to 3x limit) so the diversity pass has enough
    // candidates to draw from; the author cap and exploration reserve are
    // applied here, where they are unit-tested. 'reseen' rows are backfill,
    // not a deliberate exploration pick, so they're folded into 'trending'
    // and must not consume the exploration reserve.
    const selection = selectWithDiversity(
      overFetched.map(r => ({
        id: r.id,
        authorId: r.author_id,
        score: r.rank_score,
        // 'ranked' should not appear here (isFallback is exclusive with this
        // branch), but folding it into 'trending' defensively costs nothing.
        source: (r.source === 'reseen' || r.source === 'ranked' ? 'trending' : r.source) as SelectableItem['source'],
        row: r,
      })),
      { limit, perAuthorCap: 2, explorationShare: 0.2 },
    );
    rows = selection.items.map(s => s.row);
    // The next page's keyset cursor must reflect how deep into the
    // score-ordered candidates this page actually reached, not which rows
    // survived the author cap — see selectWithDiversity's DiversitySelection
    // docstring for why a cursor built from the kept set permanently loses
    // rows the cap rejected.
    cursor = selection.lastExamined
      ? { score: selection.lastExamined.score, id: selection.lastExamined.id }
      : undefined;
  }

  const profileById = new Map<string, SupabaseProfileRow>(
    rows.map(r => [r.author_id, {
      id: r.author_id,
      username: r.username,
      display_name: r.display_name,
      bio: r.bio,
      avatar_color: r.avatar_color,
      avatar_url: r.avatar_url,
      is_verified: r.is_verified,
      created_at: '',
      follower_count: r.follower_count,
    }])
  );

  // Engagement state is computed only for the rows actually returned after
  // diversity trimming — not the full over-fetched set — and all three
  // queries are scoped to those ids, same as fetchRankedFeed above.
  const ids = rows.map(r => r.id);
  const [{ data: likeRows }, { data: bmRows }, { data: repostRows }, music] = await Promise.all([
    supabase.from('echo_likes').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    supabase.from('echo_bookmarks').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    fetchEchoMusic(ids),
  ]);
  const liked = new Set((likeRows ?? []).map((r: { echo_id: string }) => r.echo_id));
  const bookmarked = new Set((bmRows ?? []).map((r: { echo_id: string }) => r.echo_id));
  const reposted = new Set((repostRows ?? []).map((r: { echo_id: string }) => r.echo_id));

  const items = await translateFeedItems(rows.map(row =>
    mapEchoRowToFeedItem(
      withEchoMusic(row as SupabaseEchoRow, music),
      profileById.get(row.author_id),
      liked, bookmarked, reposted
    )
  ));

  // Convey the keyset cursor to useInfiniteFeed by attaching it to the last
  // item: FeedItem[] is the established return type for every feed fetcher,
  // and an extra optional field on the last item is invisible to every other
  // caller (the non-paginated useFeed() call, translateFeedItems, rendering)
  // while surviving straight through react-query's cache — unlike a property
  // on the array itself, which JSON.stringify (and the MMKV query persister)
  // silently drops. Omitted on the fallback path's untrimmed rows, where the
  // last row's own rankScore is already a correct cursor.
  if (!isFallback && cursor && items.length > 0) {
    items[items.length - 1] = { ...items[items.length - 1], personalFeedCursor: cursor };
  }

  return items;
}

export async function fetchSimilarEchoes(echoId: string, limit = 6): Promise<FeedItem[]> {
  const { data, error } = await supabase.rpc('get_similar_echoes', {
    p_echo_id: echoId,
    p_limit: limit,
  });
  if (error) throw error;
  const rows = (data ?? []) as (SupabaseEchoRow & SupabaseProfileRow & { distance: number })[];
  if (rows.length === 0) return [];
  const empty = new Set<string>();
  return await translateFeedItems(rows.map(row => {
    const profile: SupabaseProfileRow = {
      id: row.author_id,
      username: row.username,
      display_name: row.display_name,
      bio: undefined,
      avatar_color: row.avatar_color,
      avatar_url: row.avatar_url,
      is_verified: row.is_verified,
      created_at: '',
    };
    return mapEchoRowToFeedItem(row as SupabaseEchoRow, profile, empty, empty, empty);
  }));
}

// Evolutions (trending remix lineages)
type TrendingEvolutionRow = {
  root_id: string;
  root_title: string | null;
  root_prompt: string;
  root_response: string;
  root_created_at: string;
  root_media_urls: string[] | null;
  root_author_id: string;
  root_username: string;
  root_display_name: string;
  root_avatar_color: string;
  root_avatar_url: string | null;
  root_is_verified: boolean;
  branch_count: number;
  agree_count: number;
  challenge_count: number;
  reframe_count: number;
  story_count: number;
  evidence_count: number;
  question_count: number;
  unique_authors: number;
  tree_engagement: number;
  newest_remix_at: string | null;
};

function rowToPerspectiveCounts(row: {
  agree_count?: number | null;
  challenge_count?: number | null;
  reframe_count?: number | null;
  story_count?: number | null;
  evidence_count?: number | null;
  question_count?: number | null;
}): PerspectiveCounts {
  return {
    agree: row.agree_count ?? 0,
    challenge: row.challenge_count ?? 0,
    reframe: row.reframe_count ?? 0,
    story: row.story_count ?? 0,
    evidence: row.evidence_count ?? 0,
    question: row.question_count ?? 0,
  };
}

export async function fetchTrendingEvolutions(limit = 30): Promise<EvolutionGroup[]> {
  const { data, error } = await supabase.rpc('get_trending_evolutions', { p_limit: limit });
  if (error) throw error;
  const rows = (data ?? []) as TrendingEvolutionRow[];
  return rows.map(r => ({
    rootId: r.root_id,
    // An uncaptioned photo root saved before 2026-12 carries 'Photo post' in both (placeholderCaption.ts).
    rootTitle: r.root_media_urls?.length ? withoutPlaceholderCaption(r.root_title) : r.root_title,
    rootPrompt: r.root_media_urls?.length ? withoutPlaceholderCaption(r.root_prompt) : r.root_prompt,
    rootResponse: r.root_response,
    rootCreatedAt: r.root_created_at,
    rootMediaUrls: r.root_media_urls ?? undefined,
    rootAuthorId: r.root_author_id,
    rootUsername: r.root_username,
    rootDisplayName: r.root_display_name,
    rootAvatarColor: r.root_avatar_color,
    rootAvatarUrl: r.root_avatar_url ?? undefined,
    rootIsVerified: r.root_is_verified,
    branchCount: r.branch_count,
    perspectiveCounts: rowToPerspectiveCounts(r),
    uniqueAuthors: r.unique_authors,
    treeEngagement: r.tree_engagement,
    newestRemixAt: r.newest_remix_at,
  }));
}

type RemixTreeRow = {
  id: string;
  parent_echo_id: string | null;
  depth: number;
  author_id: string;
  title: string | null;
  prompt: string;
  response: string;
  likes_count: number;
  comment_count: number;
  repost_count: number;
  remix_count: number;
  perspective_type: PerspectiveType | null;
  perspective_note: string | null;
  source_url: string | null;
  created_at: string;
  media_urls: string[] | null;
  username: string;
  display_name: string;
  avatar_color: string;
  avatar_url: string | null;
  is_verified: boolean;
};

export async function fetchRemixTree(rootId: string): Promise<RemixTreeNode[]> {
  const { data, error } = await supabase.rpc('get_remix_tree', { p_root_id: rootId });
  if (error) throw error;
  const rows = (data ?? []) as RemixTreeRow[];
  return rows.map(r => ({
    id: r.id,
    parentEchoId: r.parent_echo_id,
    depth: r.depth,
    authorId: r.author_id,
    // The tree rows carry no media, so the exact placeholder words are dropped whatever the post
    // type: only an old uncaptioned photo or video was ever saved with them.
    title: withoutPlaceholderCaption(r.title),
    prompt: withoutPlaceholderCaption(r.prompt),
    response: r.response,
    likesCount: r.likes_count,
    commentCount: r.comment_count,
    repostCount: r.repost_count,
    remixCount: r.remix_count,
    perspectiveType: r.perspective_type ?? undefined,
    perspectiveNote: r.perspective_note ?? undefined,
    sourceUrl: r.source_url ?? undefined,
    createdAt: r.created_at,
    mediaUrls: r.media_urls ?? undefined,
    username: r.username,
    displayName: r.display_name,
    avatarColor: r.avatar_color,
    avatarUrl: r.avatar_url ?? undefined,
    isVerified: r.is_verified,
  }));
}

export async function setRemoteLike(echoId: string, like: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (like) {
    const { error } = await supabase.from('echo_likes').insert({ echo_id: echoId, user_id: uid });
    if (error && !error.message.includes('duplicate')) throw error;
    // Only a card tap recorded a view, but a like also comes from the feed
    // button, a Reverb double-tap, the thread page and voice. Liking a post is
    // proof it was seen, so count it: likes must never outrun views.
    void recordRemoteEchoView(echoId);
  } else {
    const { error } = await supabase
      .from('echo_likes')
      .delete()
      .eq('echo_id', echoId)
      .eq('user_id', uid);
    if (error) throw error;
  }
}

export async function setRemoteBookmark(echoId: string, bookmark: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (bookmark) {
    const { error } = await supabase.from('echo_bookmarks').insert({ echo_id: echoId, user_id: uid });
    if (error && !error.message.includes('duplicate')) throw error;
  } else {
    const { error } = await supabase
      .from('echo_bookmarks')
      .delete()
      .eq('echo_id', echoId)
      .eq('user_id', uid);
    if (error) throw error;
  }
}

export async function setRemoteRepost(echoId: string, repost: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (repost) {
    const { error } = await supabase.from('echo_reposts').insert({ echo_id: echoId, user_id: uid });
    if (error && !error.message.includes('duplicate')) throw error;
  } else {
    const { error } = await supabase
      .from('echo_reposts')
      .delete()
      .eq('echo_id', echoId)
      .eq('user_id', uid);
    if (error) throw error;
  }
}

// Knowledge reactions
// Supported reaction counters.
// Each (echo, user, reaction) combo is unique; counter columns on public_echoes
// are kept in sync by DB triggers (adjust_echo_reaction_count).

import type { EchoReaction } from '../types';

/** Toggle a reaction the current user has on an echo. */
export async function setRemoteEchoReaction(
  echoId: string,
  reaction: EchoReaction,
  on: boolean,
): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (on) {
    const { error } = await supabase
      .from('echo_reactions')
      .insert({ echo_id: echoId, user_id: uid, reaction });
    if (error && !error.message.includes('duplicate')) throw error;
    // Update local progression counters without blocking the reaction.
    bumpQuestProgress('daily_react').catch(() => undefined);
  } else {
    const { error } = await supabase
      .from('echo_reactions')
      .delete()
      .eq('echo_id', echoId)
      .eq('user_id', uid)
      .eq('reaction', reaction);
    if (error) throw error;
  }
}

/** Same shape but for comments. */
export async function setRemoteCommentReaction(
  commentId: string,
  reaction: EchoReaction,
  on: boolean,
): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (on) {
    const { error } = await supabase
      .from('comment_reactions')
      .insert({ comment_id: commentId, user_id: uid, reaction });
    if (error && !error.message.includes('duplicate')) throw error;
  } else {
    const { error } = await supabase
      .from('comment_reactions')
      .delete()
      .eq('comment_id', commentId)
      .eq('user_id', uid)
      .eq('reaction', reaction);
    if (error) throw error;
  }
}

/** Fetch all reactions the current user has given on a set of echo IDs.
 *  Returns a Map<echoId, EchoReaction[]> for efficient lookup when building
 *  FeedItems. */
export async function fetchUserReactions(
  echoIds: string[],
): Promise<Map<string, EchoReaction[]>> {
  const result = new Map<string, EchoReaction[]>();
  if (!echoIds.length) return result;
  const uid = await getSessionUserId();
  if (!uid) return result;
  const { data, error } = await supabase
    .from('echo_reactions')
    .select('echo_id, reaction')
    .eq('user_id', uid)
    .in('echo_id', echoIds);
  if (error) {
    captureException(error, { tags: { module: 'supabaseEchoApi', fn: 'fetchUserReactions' } });
    return result;
  }
  for (const row of data ?? []) {
    const list = result.get(row.echo_id) ?? [];
    list.push(row.reaction as EchoReaction);
    result.set(row.echo_id, list);
  }
  return result;
}

/** Records one deduplicated view per authenticated user per echo (PK echo_id,user_id). Ignores duplicates. */
export async function recordRemoteEchoView(echoId: string): Promise<void> {
  // Best-effort: view counting must never surface an error to callers,
  // who invoke this fire-and-forget on every card tap.
  try {
    const uid = await getSessionUserId();
    if (!uid) return;
    await supabase.from('echo_views').insert({ echo_id: echoId, user_id: uid });
  } catch {
    // Offline or transient failure — drop the view.
  }
}

export async function fetchRemoteComments(echoId: string): Promise<Comment[]> {
  const { data: rows, error } = await supabase
    .from('echo_comments')
    .select('id, echo_id, author_id, content, likes_count, created_at, parent_comment_id')
    .eq('echo_id', echoId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  const list = rows || [];
  if (list.length === 0) return [];

  const commentIds = list.map((r: { id: string }) => r.id);
  const authorIds = [...new Set(list.map((r: { author_id: string }) => r.author_id))];

  // Fetch profiles and current user's likes in parallel
  const uid = await getSessionUserId();
  const [profilesRes, likesRes, repliesRes] = await Promise.all([
    supabase.from('profiles').select(PROFILE_SELECT).in('id', authorIds),
    uid
      ? supabase.from('comment_likes').select('comment_id').in('comment_id', commentIds).eq('user_id', uid)
      : Promise.resolve({ data: [] }),
    supabase
      .from('echo_comments')
      .select('parent_comment_id')
      .in('parent_comment_id', commentIds),
  ]);

  const profileById = new Map((profilesRes.data as SupabaseProfileRow[] || []).map(p => [p.id, p]));
  const likedSet = new Set<string>((likesRes.data || []).map((r: { comment_id: string }) => r.comment_id));
  // Count replies per parent
  const replyCountMap = new Map<string, number>();
  for (const r of (repliesRes.data || []) as { parent_comment_id: string }[]) {
    replyCountMap.set(r.parent_comment_id, (replyCountMap.get(r.parent_comment_id) ?? 0) + 1);
  }

  return list.map((r: {
    id: string;
    echo_id: string;
    author_id: string;
    content: string;
    likes_count: number;
    created_at: string;
    parent_comment_id: string | null;
  }) => {
    const p = profileById.get(r.author_id);
    const username = p?.username ?? 'user';
    return {
      id: r.id,
      echoId: r.echo_id,
      userId: r.author_id,
      username,
      displayName: p?.display_name || username,
      avatarColor: p?.avatar_color || '#3B82F6',
      avatarUrl: p?.avatar_url ?? undefined,
      isVerified: p?.is_verified ?? false,
      content: r.content,
      likes: r.likes_count ?? 0,
      isLiked: likedSet.has(r.id),
      replyCount: replyCountMap.get(r.id) ?? 0,
      parentId: r.parent_comment_id ?? undefined,
      createdAt: r.created_at,
    };
  });
}

export async function setRemoteCommentLike(commentId: string, like: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (like) {
    const { error } = await supabase.from('comment_likes').insert({ comment_id: commentId, user_id: uid });
    if (error && !error.message.includes('duplicate')) throw error;
  } else {
    const { error } = await supabase.from('comment_likes').delete().eq('comment_id', commentId).eq('user_id', uid);
    if (error) throw error;
  }
}

export async function submitRemoteReport(params: {
  targetType: 'echo' | 'user' | 'comment' | 'message' | 'group';
  targetId: string;
  reason: string;
  details?: string;
  disclosure?: Disclosure;
}): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.from('reports').insert({
    reporter_id: uid,
    target_type: params.targetType,
    target_id: params.targetId,
    reason: params.reason,
    details: params.details ?? null,
    ...(params.disclosure ? {
      disclosed_content: params.disclosure.content,
      disclosed_context: params.disclosure.context,
      disclosed_message_key: params.disclosure.messageKey,
    } : {}),
  });
  if (error) throw error;
}

export interface MyReport {
  id: string;
  targetType: 'echo' | 'user' | 'comment';
  targetId: string;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  actionTaken: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export async function fetchMyReports(): Promise<MyReport[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('reports')
    .select('id, target_type, target_id, reason, status, action_taken, created_at, reviewed_at')
    .eq('reporter_id', uid)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []).map((r: {
    id: string; target_type: string; target_id: string; reason: string;
    status: string; action_taken: string | null; created_at: string; reviewed_at: string | null;
  }) => ({
    id: r.id,
    targetType: r.target_type as MyReport['targetType'],
    targetId: r.target_id,
    reason: r.reason,
    status: r.status as MyReport['status'],
    actionTaken: r.action_taken,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
  }));
}

// ── DSA Art. 20 Appeals ──────────────────────────────────────────────────────

export interface MyAppeal {
  id: string;
  reportId: string | null;
  decisionId: string | null;
  reason: string;
  status: 'pending' | 'upheld' | 'overturned';
  moderatorNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

// Statement of reasons (DSA Art. 17) — the moderation decision an author can appeal.
export interface ModerationDecision {
  id: string;
  echoId: string | null;
  decisionType: 'content_removed' | 'content_restricted' | 'account_suspended';
  ground: string;
  reason: string;
  automated: boolean;
  createdAt: string;
  appealDeadline: string;
}

export async function submitAppeal(reportId: string, reason: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('appeals')
    .insert({ report_id: reportId, appellant_id: uid, reason: reason.trim() });
  if (error) throw error;
}

// DSA Art. 20 — an author appeals a moderation decision against their own content.
export async function submitDecisionAppeal(decisionId: string, reason: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('appeals')
    .insert({ decision_id: decisionId, appellant_id: uid, reason: reason.trim() });
  if (error) throw error;
}

// Fetch the statement of reasons the author is appealing (RLS: subject-only).
export async function fetchModerationDecision(id: string): Promise<ModerationDecision | null> {
  const { data, error } = await supabase
    .from('moderation_decisions')
    .select('id, echo_id, decision_type, ground, reason, automated, created_at, appeal_deadline')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  return {
    id: d.id,
    echoId: d.echo_id ?? null,
    decisionType: d.decision_type,
    ground: d.ground,
    reason: d.reason,
    automated: d.automated,
    createdAt: d.created_at,
    appealDeadline: d.appeal_deadline,
  };
}

export async function fetchMyAppeals(): Promise<MyAppeal[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('appeals')
    .select('id, report_id, decision_id, reason, status, moderator_note, created_at, resolved_at')
    .eq('appellant_id', uid)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []).map((a: any) => ({
    id: a.id,
    reportId: a.report_id ?? null,
    decisionId: a.decision_id ?? null,
    reason: a.reason,
    status: a.status as MyAppeal['status'],
    moderatorNote: a.moderator_note ?? null,
    createdAt: a.created_at,
    resolvedAt: a.resolved_at ?? null,
  }));
}

// ─── Moderator: DSA Art. 20 appeal review ────────────────────────────────────

export interface PendingAppeal {
  id: string;
  // 'report' = a reporter contesting a dismissed report; 'decision' = an author
  // contesting a moderation decision against their own content (Art. 20 core).
  kind: 'report' | 'decision';
  reportId: string | null;
  decisionId: string | null;
  appellantUsername: string;
  appellantDisplayName: string;
  appellantId: string;
  reportReason: string;
  reportTargetType: 'echo' | 'user' | 'comment';
  decisionType: string | null;
  decisionReason: string; // the statement of reasons the author is contesting
  appealReason: string;
  createdAt: string;
  daysRemaining: number;
}

export async function fetchPendingAppeals(): Promise<PendingAppeal[]> {
  const { data, error } = await supabase
    .from('appeals')
    .select(`
      id, report_id, decision_id, appellant_id, reason, created_at,
      profiles!appellant_id (username, display_name),
      reports!report_id (reason, target_type),
      moderation_decisions!decision_id (decision_type, reason, ground)
    `)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(100);
  if (error) throw error;
  const now = Date.now();
  return (data ?? []).map((a: any) => {
    const age = Math.floor((now - new Date(a.created_at).getTime()) / 86400000);
    return {
      id: a.id,
      kind: a.decision_id ? 'decision' : 'report',
      reportId: a.report_id ?? null,
      decisionId: a.decision_id ?? null,
      appellantId: a.appellant_id,
      appellantUsername: a.profiles?.username ?? 'unknown',
      appellantDisplayName: a.profiles?.display_name ?? a.profiles?.username ?? 'Unknown',
      reportReason: a.reports?.reason ?? '',
      reportTargetType: a.reports?.target_type ?? 'echo',
      decisionType: a.moderation_decisions?.decision_type ?? null,
      decisionReason: a.moderation_decisions?.reason ?? '',
      appealReason: a.reason,
      createdAt: a.created_at,
      daysRemaining: Math.max(0, 14 - age),
    };
  });
}

export async function resolveAppeal(
  appealId: string,
  resolution: 'upheld' | 'overturned',
  note: string,
): Promise<void> {
  const { error } = await supabase
    .from('appeals')
    .update({
      status: resolution,
      moderator_note: note.trim() || null,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', appealId);
  if (error) throw error;
}

export async function fetchCurrentUserProfile(): Promise<SupabaseProfileRow | null> {
  const uid = await getSessionUserId();
  if (!uid) return null;
  return fetchRemoteProfile(uid);
}

/**
 * Insert a comment.
 *
 * `clientId` makes the write idempotent: it becomes the row's primary key, so
 * replaying the same queued comment collides instead of posting twice. The
 * offline outbox passes its op id here — without it, a drain that runs after a
 * request succeeded but its response was lost would duplicate the comment.
 */
export async function insertRemoteComment(
  echoId: string,
  content: string,
  parentCommentId?: string,
  clientId?: string,
): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { data, error } = await supabase
    .from('echo_comments')
    .insert({
      ...(clientId ? { id: clientId } : {}),
      echo_id: echoId,
      author_id: uid,
      content,
      ...(parentCommentId ? { parent_comment_id: parentCommentId } : {}),
    })
    .select('id')
    .single();
  if (error) {
    // Only a reused client id proves this is the same comment: an earlier
    // attempt landed and just outlived its timeout. That attempt wires its
    // own mentions, so there is nothing left to do.
    if (clientId && (error as { code?: string }).code === '23505') return;
    throw error;
  }

  // Parse + wire @-mentions. Best-effort; never blocks comment insert.
  const usernames = parseMentions(content);
  if (usernames.length && data?.id) {
    insertCommentMentions(data.id, usernames).catch(() => undefined);
  }
}

export async function fetchRemoteProfile(userId: string): Promise<SupabaseProfileRow | null> {
  const identifier = normalizeProfileIdentifier(userId);
  const query = supabase
    .from('profiles')
    .select(PROFILE_SELECT);
  const { data, error } = await (UUID_RE.test(identifier)
    ? query.eq('id', identifier)
    : query.eq('username', identifier)
  ).maybeSingle();
  if (error) throw error;
  return data as SupabaseProfileRow | null;
}

/**
 * Set or clear the authenticated user's pinned signature echo.
 * Passing null unpins. RLS guarantees you can only update your own row.
 */
export async function setPinnedEcho(echoId: string | null): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('profiles')
    .update({ pinned_echo_id: echoId })
    .eq('id', uid);
  if (error) throw error;
}

/**
 * Echoes this user has reposted — the profile's "Reechoed" section.
 *
 * Reposts are stored as (user_id, echo_id) rows rather than duplicated echoes,
 * so this resolves the ids and then loads the echoes with their own authors.
 * The moderation gate is applied for the same reason the feed applies it: a
 * repost must not become a way to surface content the feed itself would hide.
 */
export async function fetchRemoteRepostsByUser(userId: string): Promise<FeedItem[]> {
  const { data: repostRows, error: repostErr } = await supabase
    .from('echo_reposts')
    .select('echo_id, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (repostErr) throw repostErr;

  const ids = (repostRows || []).map((r: { echo_id: string }) => r.echo_id).filter(Boolean);
  if (ids.length === 0) return [];

  const { data: echoes, error } = await supabase
    .from('public_echoes')
    .select(ECHO_SELECT)
    .in('id', ids)
    .eq('check_content', true);
  if (error) throw error;

  const rows = (echoes || []) as SupabaseEchoRow[];
  if (rows.length === 0) return [];

  // Reposted echoes belong to other people, so every distinct author is needed.
  const authorIds = Array.from(new Set(rows.map(r => r.author_id).filter(Boolean)));
  const { data: profileRows } = await supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('id', authorIds);
  const profileById = new Map(
    ((profileRows || []) as SupabaseProfileRow[]).map(pr => [pr.id, pr]),
  );

  const uid = await getSessionUserId();
  let liked = new Set<string>();
  let bookmarked = new Set<string>();
  let reposted = new Set<string>();
  if (uid) {
    const [{ data: likeRows }, { data: bmRows }, { data: rpRows }] = await Promise.all([
      supabase.from('echo_likes').select('echo_id').eq('user_id', uid).in('echo_id', ids),
      supabase.from('echo_bookmarks').select('echo_id').eq('user_id', uid).in('echo_id', ids),
      supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    ]);
    liked = new Set((likeRows || []).map((r: { echo_id: string }) => r.echo_id));
    bookmarked = new Set((bmRows || []).map((r: { echo_id: string }) => r.echo_id));
    reposted = new Set((rpRows || []).map((r: { echo_id: string }) => r.echo_id));
  }

  // `in` does not preserve order, so restore the order they were reposted in.
  const byId = new Map(rows.map(r => [r.id, r]));
  return ids
    .map(id => byId.get(id))
    .filter((r): r is SupabaseEchoRow => !!r)
    .map(echo =>
      mapEchoRowToFeedItem(echo, profileById.get(echo.author_id), liked, bookmarked, reposted),
    );
}

/**
 * An author's echoes, with the viewer's like/bookmark/repost state.
 *
 * Two round trips, not three: the echoes and the author's profile are asked for
 * together (they need only the author id), and only the viewer-state lookups wait
 * for the echo ids. Pass `author` when the caller already has the profile, or a
 * promise for it that is already in flight, so it is not fetched a second time.
 */
export async function fetchRemoteEchoesByAuthor(
  authorId: string,
  author?: SupabaseProfileRow | null | Promise<SupabaseProfileRow | null>,
): Promise<FeedItem[]> {
  const authorPromise: Promise<SupabaseProfileRow | null> = author !== undefined
    ? Promise.resolve(author)
    : Promise.resolve(
        supabase.from('profiles').select(PROFILE_SELECT).eq('id', authorId).maybeSingle(),
      ).then(({ data }) => (data as SupabaseProfileRow | null) ?? null);

  const [{ data: echoes, error }, authorRow] = await Promise.all([
    supabase
      .from('public_echoes')
      .select(ECHO_SELECT)
      .eq('author_id', authorId)
      .order('created_at', { ascending: false }),
    authorPromise.catch(() => null),
  ]);
  if (error) throw error;
  const rows = (echoes || []) as SupabaseEchoRow[];
  if (rows.length === 0) return [];

  const uid = await getSessionUserId();
  let liked = new Set<string>();
  let bookmarked = new Set<string>();
  let reposted = new Set<string>();
  if (uid && rows.length) {
    const ids = rows.map(r => r.id);
    const [{ data: likeRows }, { data: bmRows }, { data: repostRows }] = await Promise.all([
      supabase.from('echo_likes').select('echo_id').eq('user_id', uid).in('echo_id', ids),
      supabase.from('echo_bookmarks').select('echo_id').eq('user_id', uid).in('echo_id', ids),
      supabase.from('echo_reposts').select('echo_id').eq('user_id', uid).in('echo_id', ids),
    ]);
    liked = new Set((likeRows || []).map((r: { echo_id: string }) => r.echo_id));
    bookmarked = new Set((bmRows || []).map((r: { echo_id: string }) => r.echo_id));
    reposted = new Set((repostRows || []).map((r: { echo_id: string }) => r.echo_id));
  }

  return rows.map(echo =>
    mapEchoRowToFeedItem(echo, authorRow || undefined, liked, bookmarked, reposted)
  );
}

export async function isRemoteFollowing(targetUserId: string): Promise<boolean> {
  const uid = await getSessionUserId();
  if (!uid) return false;
  const { data, error } = await supabase
    .from('follows')
    .select('follower_id')
    .eq('follower_id', uid)
    .eq('following_id', targetUserId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

export type FollowOutcome = 'following' | 'requested' | 'none';

/** What the server last answered for each person, for the caller that cannot take a return value. */
const followOutcomes = new Map<string, FollowOutcome>();
export function takeFollowOutcome(targetUserId: string): FollowOutcome | undefined {
  const outcome = followOutcomes.get(targetUserId);
  followOutcomes.delete(targetUserId);
  return outcome;
}

/**
 * Follow or unfollow. A public account is followed at once; a private one only
 * receives a request, which the server decides (request_follow), so a stale
 * client cannot guess wrong; read it with takeFollowOutcome. Unfollowing also
 * withdraws a pending request: either may exist and neither is an error when absent.
 */
export async function setRemoteFollow(targetUserId: string, follow: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (follow) {
    const { data, error } = await supabase.rpc('request_follow', { p_target: targetUserId });
    if (error) throw error;
    followOutcomes.set(targetUserId, data === 'requested' ? 'requested' : 'following');
    return;
  }
  const [removed, withdrawn] = await Promise.all([
    supabase.from('follows').delete().eq('follower_id', uid).eq('following_id', targetUserId),
    supabase.rpc('cancel_follow_request', { p_target: targetUserId }),
  ]);
  if (removed.error) throw removed.error;
  if (withdrawn.error) throw withdrawn.error;
}

/** Has the viewer asked to follow this (private) account and not yet been answered? */
/**
 * The photo descriptions of these posts, by id. Read from the table (row-level
 * security decides what the viewer may see), not the feed functions, which return
 * a fixed column list. Posts with none are left out.
 */
export async function fetchEchoAltTexts(echoIds: string[]): Promise<Record<string, string[]>> {
  if (echoIds.length === 0) return {};
  const { data, error } = await supabase
    .from('public_echoes')
    .select('id, media_alt')
    .in('id', echoIds)
    .not('media_alt', 'is', null);
  if (error) throw error;
  const out: Record<string, string[]> = {};
  for (const row of (data ?? []) as { id: string; media_alt: string[] | null }[]) {
    if (row.media_alt?.some(a => a?.trim())) out[row.id] = row.media_alt.map(a => a ?? '');
  }
  return out;
}

export async function isRemoteFollowRequested(targetUserId: string): Promise<boolean> {
  const uid = await getSessionUserId();
  if (!uid) return false;
  const { data, error } = await supabase
    .from('follow_requests')
    .select('target_id')
    .eq('requester_id', uid)
    .eq('target_id', targetUserId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

/** Everyone the viewer has asked to follow and is still waiting on. */
export async function fetchMyFollowRequestIds(): Promise<string[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase.from('follow_requests').select('target_id').eq('requester_id', uid);
  if (error) throw error;
  return (data || []).map((r: { target_id: string }) => r.target_id);
}

export interface IncomingFollowRequest {
  requesterId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  createdAt: string;
}

type IncomingRequestRow = {
  requester_id: string;
  created_at: string;
  requester: { username: string; display_name: string | null; avatar_color: string | null; avatar_url: string | null } | null;
};

/** Requests made to the viewer, newest first. */
export async function fetchIncomingFollowRequests(): Promise<IncomingFollowRequest[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('follow_requests')
    .select('requester_id, created_at, requester:profiles!requester_id(username, display_name, avatar_color, avatar_url)')
    .eq('target_id', uid)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return ((data ?? []) as unknown as IncomingRequestRow[])
    .filter(r => r.requester)
    .map(r => ({
      requesterId: r.requester_id,
      username: r.requester!.username,
      displayName: r.requester!.display_name || r.requester!.username,
      avatarColor: r.requester!.avatar_color || '#6366F1',
      avatarUrl: r.requester!.avatar_url,
      createdAt: r.created_at,
    }));
}

/** Approve or decline. False means the request was already gone (withdrawn or answered elsewhere). */
export async function respondToFollowRequest(requesterId: string, accept: boolean): Promise<boolean> {
  const { data, error } = await supabase.rpc('respond_follow_request', { p_requester: requesterId, p_accept: accept });
  if (error) throw error;
  return data === true;
}

/**
 * Followers of a profile. A primary-key read of the trigger-maintained
 * profiles.follower_count, not a count over every follows row (which grew with
 * the audience and is paid on every profile view).
 */
export async function fetchRemoteFollowersCount(userId: string): Promise<number> {
  const { data, error } = await supabase
    .from('profiles')
    .select('follower_count')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return (data as { follower_count: number | null } | null)?.follower_count ?? 0;
}

export async function fetchRemoteFollowingCount(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('follows')
    .select('*', { count: 'exact', head: true })
    .eq('follower_id', userId);
  if (error) throw error;
  return count ?? 0;
}

export async function fetchRemoteFollowers(userId: string): Promise<SupabaseProfileRow[]> {
  const { data: rows, error } = await supabase
    .from('follows')
    .select('follower_id')
    .eq('following_id', userId);
  if (error) throw error;
  const ids = (rows || []).map((r: { follower_id: string }) => r.follower_id);
  if (!ids.length) return [];
  const { data: profiles, error: e2 } = await supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('id', ids);
  if (e2) throw e2;
  return (profiles || []) as SupabaseProfileRow[];
}

export async function fetchRemoteFollowingProfiles(userId: string): Promise<SupabaseProfileRow[]> {
  const { data: rows, error } = await supabase
    .from('follows')
    .select('following_id')
    .eq('follower_id', userId);
  if (error) throw error;
  const ids = (rows || []).map((r: { following_id: string }) => r.following_id);
  if (!ids.length) return [];
  const { data: profiles, error: e2 } = await supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('id', ids);
  if (e2) throw e2;
  return (profiles || []) as SupabaseProfileRow[];
}

/** Who liked a post, newest like first. Likes are readable on any post the viewer can see (RLS), so no migration is needed. */
export async function fetchEchoLikers(echoId: string, limit = 200): Promise<{ profile: SupabaseProfileRow; likedAt: string }[]> {
  const { data: rows, error } = await supabase
    .from('echo_likes')
    .select('user_id, created_at')
    .eq('echo_id', echoId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  const likes = (rows || []) as { user_id: string; created_at: string }[];
  if (!likes.length) return [];
  const { data: profiles, error: e2 } = await supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('id', likes.map(l => l.user_id));
  if (e2) throw e2;
  const byId = new Map(((profiles || []) as SupabaseProfileRow[]).map(p => [p.id, p]));
  // A like whose profile is gone (deleted account) is dropped rather than shown blank.
  return likes.flatMap(l => {
    const profile = byId.get(l.user_id);
    return profile ? [{ profile, likedAt: l.created_at }] : [];
  });
}

// The current viewer's follow relationships, for annotating connection lists:
// `following` = ids the viewer follows; `followers` = ids that follow the viewer.
export async function fetchMyFollowSets(): Promise<{ following: string[]; followers: string[] }> {
  const uid = await getSessionUserId();
  if (!uid) return { following: [], followers: [] };
  const [fg, fr] = await Promise.all([
    supabase.from('follows').select('following_id').eq('follower_id', uid),
    supabase.from('follows').select('follower_id').eq('following_id', uid),
  ]);
  if (fg.error) throw fg.error;
  if (fr.error) throw fr.error;
  return {
    following: (fg.data || []).map((r: { following_id: string }) => r.following_id),
    followers: (fr.data || []).map((r: { follower_id: string }) => r.follower_id),
  };
}

export async function updateRemoteProfile(updates: {
  username?: string;
  display_name?: string;
  bio?: string;
  avatar_color?: string;
  avatar_url?: string | null;
  pronouns?: string | null;
  mood?: string | null;
  mood_expires_at?: string | null;
  is_private?: boolean;
  dm_privacy?: 'everyone' | 'followers' | 'nobody';
  activity_status?: boolean;
  online_status?: boolean;
  read_receipts?: boolean;
  personalized_notifications?: boolean;
  /** Author opt-out for offline saving of their media. */
  allow_downloads?: boolean;
  // content + AI prefs — synced across all devices
  ai_model?: 'gemini-2.5-flash' | 'gemini-2.5-pro' | 'gemini-2.5-flash-lite';
  sensitive_content_filter?: boolean;
  content_language?: string;
  stream_responses?: boolean;
  auto_save_chats?: boolean;
  /** Per-kind push switches; see lib/notifications/routing.ts. */
  notification_prefs?: Record<string, boolean>;
  /** ISO date. The server enforces the minimum age; the client only asks. */
  date_of_birth?: string;
}): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.from('profiles').update(updates).eq('id', uid);
  if (error) throw error;
}

/** The signed-in user's rank, computed live (get_my_rank answers only about auth.uid()). */
export async function fetchMyRank(): Promise<MyRank | null> {
  const { data, error } = await supabase.rpc('get_my_rank');
  if (error) throw error;
  if (!data) return null;
  const d = data as { points: number; last_active_at: string | null; breakdown: MyRank['breakdown'] };
  return { points: d.points ?? 0, lastActiveAt: d.last_active_at ?? null, breakdown: d.breakdown };
}

/**
 * How the signed-in user's own echoes did over the last `days` local days (1..90), as totals,
 * a daily series and their top echoes. get_my_insights answers only about auth.uid(): it takes
 * no user id and returns counts, never who viewed, liked, commented, reposted or followed.
 * `timeZone` is an IANA name; the server falls back to UTC for one it does not know.
 */
export async function fetchMyInsights(days: number, timeZone: string): Promise<MyInsights | null> {
  const { data, error } = await supabase.rpc('get_my_insights', { p_days: days, p_tz: timeZone });
  if (error) throw error;
  return parseInsights(data);
}

export interface AuthorRank { tier: number; activeAt: string | null }

/**
 * Stored tiers for a batch of authors (refresh_ranks keeps them hourly).
 * Non-uuid ids (local drafts, seed content) are skipped: one of them in the
 * `in` filter would fail the whole batch with 22P02.
 */
export async function fetchAuthorRanks(ids: string[]): Promise<Record<string, AuthorRank>> {
  const valid = [...new Set(ids.filter(id => UUID_RE.test(id)))];
  if (valid.length === 0) return {};
  const { data, error } = await supabase.from('profiles').select('id, rank_tier, rank_active_at').in('id', valid);
  if (error) throw error;
  const out: Record<string, AuthorRank> = {};
  for (const row of (data ?? []) as { id: string; rank_tier: number | null; rank_active_at: string | null }[]) {
    out[row.id] = { tier: row.rank_tier ?? 0, activeAt: row.rank_active_at };
  }
  return out;
}

/**
 * Ask the server whether someone else holds this handle (username_available:
 * one case-insensitive index lookup, caller's own row excluded). A database
 * that does not have the function yet falls back to the exact-match lookup it
 * replaces, so a client update can never be ahead of the migration and break
 * sign-up.
 */
async function fetchUsernameTaken(username: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('username_available', { p_username: username });
  if (!error && typeof data === 'boolean') return !data;
  const missing = error && (error.code === 'PGRST202' || error.code === '42883' || /username_available/i.test(error.message ?? ''));
  if (error && !missing) throw error;

  const uid = await getSessionUserId();
  let query = supabase.from('profiles').select('id').eq('username', username);
  if (uid) query = query.neq('id', uid);
  const { data: rows, error: lookupError } = await query.limit(1);
  if (lookupError) throw lookupError;
  return (rows?.length ?? 0) > 0;
}

const usernameChecker = createUsernameChecker({ fetchTaken: fetchUsernameTaken });
let usernameCheckerUid: string | null = null;

/** Whether another account already holds this handle. The caller's own row
 *  doesn't count, so re-saving an unchanged profile never trips it. Cached and
 *  de-duplicated (lib/social/usernameCheck); the answer is per signed-in user,
 *  because "yours" reads as available only to you. */
export async function isUsernameTaken(username: string): Promise<boolean> {
  const uid = await getSessionUserId();
  if (uid !== usernameCheckerUid) {
    usernameChecker.clear();
    usernameCheckerUid = uid;
  }
  return usernameChecker.isTaken(username);
}

/**
 * The signed-in user's age in whole years, or null when no date of birth is on
 * file. The column itself is unreadable by clients on purpose — this RPC is
 * the only way to ask, and it answers only about the caller.
 */
export async function fetchMyAgeYears(): Promise<number | null> {
  const uid = await getSessionUserId();
  // No session is not "no date of birth on file": answering null here made the
  // birthday gate appear for an app that thought it was signed in but had no
  // session, and its save then failed. Throw, so callers treat it as a check
  // that could not be made (both show nothing in that case).
  if (!uid) throw new Error(NOT_SIGNED_IN);
  const { data, error } = await supabase.rpc('user_age_years', { p_uid: uid });
  if (error) throw error;
  return typeof data === 'number' ? data : null;
}

/**
 * Save the signed-in user's date of birth (the one-time AgeConfirmGate for
 * accounts created before the sign-up age step).
 *
 * personalized_notifications travels in the same statement: the minors
 * trigger only lets it stay on when it can see an adult birthday, and the
 * setting has been on by default since 20260930130000. validate_date_of_birth
 * rejects future, implausible and under-18 dates server-side.
 */
export async function saveMyDateOfBirth(dobIso: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error(NOT_SIGNED_IN);
  const { error } = await supabase
    .from('profiles')
    .update({ date_of_birth: dobIso, personalized_notifications: true })
    .eq('id', uid);
  if (error) throw error;
}

/**
 * Store the interests someone picked, replacing whatever was there, then
 * rebuild their taste vector so the next feed already reflects the change.
 * Best effort: a failure here must never block the flow that called it.
 */
export async function syncInterests(labels: readonly string[]): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const rows = interestRows(uid, labels);
  try {
    await supabase.from('user_interests').delete().eq('user_id', uid);
    if (rows.length) {
      const { error } = await supabase.from('user_interests').insert(rows);
      if (error) throw error;
    }
    await supabase.rpc('refresh_user_taste', { p_user_id: uid });
  } catch (e) {
    captureException(e, { tags: { source: 'interests_sync' } });
  }
}

/** Pull content + AI settings from the server and apply to local store. */
export async function fetchAndApplyRemoteSettings(): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { data, error } = await supabase
    .from('profiles')
    .select('ai_model, sensitive_content_filter, content_language, stream_responses, auto_save_chats, is_private, dm_privacy, activity_status, online_status, read_receipts, personalized_notifications, allow_downloads, notification_prefs')
    .eq('id', uid)
    .single();
  if (error || !data) return;
  const { useAppStore } = require('../store/useAppStore') as typeof import('../store/useAppStore');
  const s = useAppStore.getState();
  if (data.ai_model)                          s.setAiModel(data.ai_model as any);
  if (data.sensitive_content_filter != null)  s.setSensitiveContentFilter(data.sensitive_content_filter);
  if (data.content_language)                  s.setContentLanguage(data.content_language);
  if (data.stream_responses != null)          s.setStreamResponses(data.stream_responses);
  if (data.auto_save_chats != null)           s.setAutoSaveChats(data.auto_save_chats);
  if (data.notification_prefs) {
    const { applyNotificationPrefs } = require('./notifications/prefsSync') as typeof import('./notifications/prefsSync');
    applyNotificationPrefs(data.notification_prefs as Record<string, unknown>);
  }
  if (data.is_private != null)                s.setPrivateAccount(data.is_private);
  if (data.dm_privacy)                        s.setDmPrivacy(data.dm_privacy as any);
  if (data.activity_status != null)           s.setActivityStatus(data.activity_status);
  if (data.online_status != null)             s.setOnlineStatus(data.online_status);
  if (data.read_receipts != null)             s.setReadReceipts(data.read_receipts);
  if (data.allow_downloads != null)           s.setAllowDownloads(data.allow_downloads);
  if (data.personalized_notifications != null) s.setPersonalizedNotifications(data.personalized_notifications);
}

// Badges
export interface Badge {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  tier: 'bronze' | 'silver' | 'gold' | 'special';
  criteria: Record<string, unknown>;
  earned?: boolean;
  awarded_at?: string;
}

/** All defined badges + which ones the current viewer has earned. */
export async function fetchBadges(): Promise<Badge[]> {
  const { data: allBadges, error } = await supabase
    .from('badges')
    .select('id, slug, name, description, icon, tier, criteria')
    .order('tier', { ascending: true });
  if (error) throw error;
  const list = (allBadges as Badge[]) ?? [];

  const uid = await getSessionUserId();
  if (!uid) return list;
  const { data: earned } = await supabase
    .from('user_badges')
    .select('badge_id, awarded_at')
    .eq('user_id', uid);
  const earnedMap = new Map((earned as { badge_id: string; awarded_at: string }[] ?? []).map(e => [e.badge_id, e.awarded_at]));
  return list.map(b => ({ ...b, earned: earnedMap.has(b.id), awarded_at: earnedMap.get(b.id) }));
}

/** Award a badge to the current viewer (idempotent). Used by auto-award engine
 *  triggered on key actions like first echo, streak hits, mind-blown milestones. */
export async function awardBadge(slug: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { data: badge } = await supabase.from('badges').select('id').eq('slug', slug).maybeSingle();
  if (!badge) return;
  const { error } = await supabase
    .from('user_badges')
    .insert({ user_id: uid, badge_id: (badge as { id: string }).id });
  if (error && !error.message.includes('duplicate')) {
    captureException(error, { tags: { module: 'supabaseEchoApi', fn: 'awardBadge' } });
  }
}

// Quests
export interface Quest {
  id: string;
  slug: string;
  title: string;
  description: string;
  goal_type: 'post_count' | 'reaction_count' | 'streak_days' | 'mentions_count' | 'daily_answers';
  goal_value: number;
  reward_xp: number;
  reward_badge_id: string | null;
  recurrence: 'daily' | 'weekly' | 'monthly' | 'once';
  active: boolean;
  /** Viewer's progress on this quest (current period). */
  progress?: number;
  completed_at?: string | null;
}

/** Active quests + the viewer's progress on each (for the current recurrence window). */
export async function fetchActiveQuests(): Promise<Quest[]> {
  const { data: rows, error } = await supabase
    .from('quests')
    .select('id, slug, title, description, goal_type, goal_value, reward_xp, reward_badge_id, recurrence, active')
    .eq('active', true)
    .order('recurrence', { ascending: true });
  if (error) throw error;
  const list = (rows as Quest[]) ?? [];

  const uid = await getSessionUserId();
  if (!uid) return list;

  // Pull all user_quests for this viewer; client filters by recurrence window
  // (started_at within current day/week/month).
  const { data: ups } = await supabase
    .from('user_quests')
    .select('quest_id, started_at, progress, completed_at')
    .eq('user_id', uid);
  const upsList = (ups as { quest_id: string; started_at: string; progress: number; completed_at: string | null }[] ?? []);

  return list.map((q) => {
    // Filter user_quest rows to the current recurrence window.
    const now = Date.now();
    const winStart = (() => {
      const d = new Date();
      if (q.recurrence === 'daily') { d.setHours(0, 0, 0, 0); return d.getTime(); }
      if (q.recurrence === 'weekly') { d.setDate(d.getDate() - d.getDay()); d.setHours(0, 0, 0, 0); return d.getTime(); }
      if (q.recurrence === 'monthly') { d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime(); }
      return 0; // 'once' — any past row counts
    })();
    const match = upsList.find(r => r.quest_id === q.id && new Date(r.started_at).getTime() >= winStart);
    return {
      ...q,
      progress: match?.progress ?? 0,
      completed_at: match?.completed_at ?? null,
    };
  });
}

/** Update the viewer's progress on a quest. Upserts a user_quests row for the
 *  current recurrence window. */
export async function bumpQuestProgress(slug: string, delta = 1): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { data: quest } = await supabase
    .from('quests')
    .select('id, goal_value, recurrence')
    .eq('slug', slug)
    .maybeSingle();
  if (!quest) return;
  const q = quest as { id: string; goal_value: number; recurrence: string };

  const winStartIso = (() => {
    const d = new Date();
    if (q.recurrence === 'daily') { d.setHours(0, 0, 0, 0); return d.toISOString(); }
    if (q.recurrence === 'weekly') { d.setDate(d.getDate() - d.getDay()); d.setHours(0, 0, 0, 0); return d.toISOString(); }
    if (q.recurrence === 'monthly') { d.setDate(1); d.setHours(0, 0, 0, 0); return d.toISOString(); }
    return new Date(0).toISOString();
  })();

  // Find existing row in this window
  const { data: existing } = await supabase
    .from('user_quests')
    .select('progress, completed_at, started_at')
    .eq('user_id', uid)
    .eq('quest_id', q.id)
    .gte('started_at', winStartIso)
    .maybeSingle();

  if (existing) {
    const ex = existing as { progress: number; completed_at: string | null; started_at: string };
    const newProgress = Math.min(q.goal_value, ex.progress + delta);
    const completed = newProgress >= q.goal_value;
    const { error } = await supabase
      .from('user_quests')
      .update({
        progress: newProgress,
        ...(completed && !ex.completed_at ? { completed_at: new Date().toISOString() } : {}),
      })
      .eq('user_id', uid)
      .eq('quest_id', q.id)
      .eq('started_at', ex.started_at);
    // Best-effort gamification side-effect — log rather than throw.
    if (error) captureException(error, { tags: { fn: 'bumpQuestProgress', op: 'update' } });
  } else {
    const completed = delta >= q.goal_value;
    const { error } = await supabase.from('user_quests').insert({
      user_id: uid,
      quest_id: q.id,
      started_at: winStartIso,
      progress: Math.min(q.goal_value, delta),
      ...(completed ? { completed_at: new Date().toISOString() } : {}),
    });
    if (error && !error.message.includes('duplicate')) captureException(error, { tags: { fn: 'bumpQuestProgress', op: 'insert' } });
  }
}

// Year in Echo
export interface YearWrap {
  user_id: string;
  year: number;
  total_echoes: number;
  total_likes_received: number;
  total_reactions: number;
  top_topics: string[];
  top_echo_id: string | null;
  longest_streak: number;
  computed_at: string;
  /** When present (because we just computed it), this is the top echo's preview prompt. */
  top_echo_prompt?: string | null;
}

/** Fetch the cached Year in Echo or compute it lazily by aggregating echoes. */
export async function fetchOrComputeYearWrap(year: number = new Date().getFullYear()): Promise<YearWrap | null> {
  const uid = await getSessionUserId();
  if (!uid) return null;

  // Try cached first
  const { data: cached } = await supabase
    .from('year_wraps')
    .select('*')
    .eq('user_id', uid)
    .eq('year', year)
    .maybeSingle();
  if (cached) return cached as YearWrap;

  // Compute on the fly: aggregate the viewer's echoes from this year.
  const yearStart = new Date(year, 0, 1).toISOString();
  const yearEnd = new Date(year + 1, 0, 1).toISOString();
  const { data: rows } = await supabase
    .from('public_echoes')
    .select('id, prompt, response, likes_count, mind_blown_count, taking_notes_count, agree_count, disagree_count, created_at')
    .eq('author_id', uid)
    .gte('created_at', yearStart)
    .lt('created_at', yearEnd);
  const list = (rows as Array<{
    id: string; prompt: string; response: string; likes_count: number;
    mind_blown_count: number; taking_notes_count: number; agree_count: number; disagree_count: number;
    created_at: string;
  }> ?? []);

  const total_echoes = list.length;
  const total_likes_received = list.reduce((acc, r) => acc + (r.likes_count ?? 0), 0);
  const total_reactions = list.reduce((acc, r) => acc + (r.mind_blown_count ?? 0) + (r.taking_notes_count ?? 0) + (r.agree_count ?? 0) + (r.disagree_count ?? 0), 0);

  // Extract top topics from hashtags in prompt+response
  const tagCount = new Map<string, number>();
  for (const r of list) {
    const tags = `${r.prompt} ${r.response}`.match(/#[\wÀ-ɏ]+/gi) ?? [];
    for (const tag of tags) {
      const t = tag.toLowerCase();
      tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    }
  }
  const top_topics = [...tagCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([t]) => t);

  // Pick the top echo by likes + reactions
  const ranked = list.map(r => ({
    id: r.id,
    score: (r.likes_count ?? 0) + (r.mind_blown_count ?? 0) * 2 + (r.taking_notes_count ?? 0) + (r.agree_count ?? 0) + (r.disagree_count ?? 0),
    prompt: r.prompt,
  })).sort((a, b) => b.score - a.score);
  const top = ranked[0];

  // Persist for next time
  const wrap: YearWrap = {
    user_id: uid,
    year,
    total_echoes,
    total_likes_received,
    total_reactions,
    top_topics,
    top_echo_id: top?.id ?? null,
    longest_streak: 0, // Computed from retention separately
    computed_at: new Date().toISOString(),
    top_echo_prompt: top?.prompt ?? null,
  };
  await supabase.from('year_wraps').upsert({
    user_id: uid, year,
    total_echoes,
    total_likes_received,
    total_reactions,
    top_topics,
    top_echo_id: top?.id ?? null,
    longest_streak: 0,
    computed_at: wrap.computed_at,
  });
  return wrap;
}

// Office Hours (scheduled AMA)
export interface OfficeHour {
  id: string;
  host_id: string;
  topic: string;
  description: string | null;
  starts_at: string;
  ends_at: string;
  rsvp_count: number;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  created_at: string;
  host?: {
    username: string;
    display_name: string;
    avatar_color: string;
    avatar_url?: string | null;
    is_verified: boolean;
  };
  has_rsvp?: boolean;
}

export interface OfficeHourQuestion {
  id: string;
  office_hour_id: string;
  asker_id: string;
  question: string;
  answer: string | null;
  upvote_count: number;
  created_at: string;
  asker?: {
    username: string;
    display_name: string;
    avatar_color: string;
  };
  has_upvoted?: boolean;
}

/** Upcoming + live office hours, sorted by start time. */
export async function fetchUpcomingOfficeHours(limit = 30): Promise<OfficeHour[]> {
  const now = new Date().toISOString();
  const { data: rows, error } = await supabase
    .from('office_hours')
    .select('id, host_id, topic, description, starts_at, ends_at, rsvp_count, status, created_at')
    .gte('ends_at', now)
    .in('status', ['scheduled', 'live'])
    .order('starts_at', { ascending: true })
    .limit(limit);
  if (error) throw error;
  const list = (rows ?? []) as Array<Omit<OfficeHour, 'host' | 'has_rsvp'>>;
  if (!list.length) return [];

  const hostIds = [...new Set(list.map(r => r.host_id))];
  const [profilesRes, rsvpsRes] = await Promise.allSettled([
    supabase.from('profiles').select('id, username, display_name, avatar_color, avatar_url, is_verified').in('id', hostIds),
    (async () => {
      const uid = await getSessionUserId();
      if (!uid) return { data: [] as { office_hour_id: string }[] };
      return supabase.from('office_hour_rsvps').select('office_hour_id').eq('user_id', uid).in('office_hour_id', list.map(o => o.id));
    })(),
  ]);

  const profileById = new Map<string, { username: string; display_name: string; avatar_color: string; avatar_url?: string | null; is_verified: boolean }>();
  if (profilesRes.status === 'fulfilled') {
    for (const p of (profilesRes.value.data as Array<{ id: string; username: string; display_name: string; avatar_color: string; avatar_url?: string | null; is_verified: boolean }> | null) ?? []) {
      profileById.set(p.id, p);
    }
  }
  const rsvpSet = new Set<string>(
    (rsvpsRes.status === 'fulfilled' ? rsvpsRes.value.data ?? [] : []).map((r: { office_hour_id: string }) => r.office_hour_id),
  );

  return list.map(r => ({ ...r, host: profileById.get(r.host_id), has_rsvp: rsvpSet.has(r.id) }));
}

/** Single office hour with host + RSVP info. */
export async function fetchOfficeHour(id: string): Promise<OfficeHour | null> {
  const { data: row, error } = await supabase
    .from('office_hours')
    .select('id, host_id, topic, description, starts_at, ends_at, rsvp_count, status, created_at')
    .eq('id', id)
    .maybeSingle();
  if (error || !row) return null;
  const { data: host } = await supabase
    .from('profiles')
    .select('username, display_name, avatar_color, avatar_url, is_verified')
    .eq('id', (row as Omit<OfficeHour, 'host' | 'has_rsvp'>).host_id)
    .maybeSingle();
  const uid = await getSessionUserId();
  let has_rsvp = false;
  if (uid) {
    const { data: r } = await supabase
      .from('office_hour_rsvps')
      .select('office_hour_id')
      .eq('office_hour_id', id)
      .eq('user_id', uid)
      .maybeSingle();
    has_rsvp = !!r;
  }
  return {
    ...(row as Omit<OfficeHour, 'host' | 'has_rsvp'>),
    host: (host as { username: string; display_name: string; avatar_color: string; avatar_url?: string | null; is_verified: boolean } | null) ?? undefined,
    has_rsvp,
  };
}

export async function createOfficeHour(input: {
  topic: string;
  description?: string;
  starts_at: string;
  duration_minutes: number;
}): Promise<OfficeHour> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const ends_at = new Date(new Date(input.starts_at).getTime() + input.duration_minutes * 60000).toISOString();
  const { data, error } = await supabase
    .from('office_hours')
    .insert({
      host_id: uid,
      topic: input.topic.trim(),
      description: input.description?.trim() || null,
      starts_at: input.starts_at,
      ends_at,
    })
    .select('id, host_id, topic, description, starts_at, ends_at, rsvp_count, status, created_at')
    .single();
  if (error) throw error;
  return data as OfficeHour;
}

export async function setOfficeHourRSVP(officeHourId: string, going: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (going) {
    const { error } = await supabase.from('office_hour_rsvps').insert({ office_hour_id: officeHourId, user_id: uid });
    if (error && !error.message.includes('duplicate')) throw error;
  } else {
    const { error } = await supabase.from('office_hour_rsvps').delete().eq('office_hour_id', officeHourId).eq('user_id', uid);
    if (error) throw error;
  }
}

export async function fetchOfficeHourQuestions(officeHourId: string): Promise<OfficeHourQuestion[]> {
  const { data: rows, error } = await supabase
    .from('office_hour_questions')
    .select('id, office_hour_id, asker_id, question, answer, upvote_count, created_at')
    .eq('office_hour_id', officeHourId)
    .order('upvote_count', { ascending: false })
    .order('created_at', { ascending: true });
  if (error) throw error;
  const list = (rows ?? []) as Array<Omit<OfficeHourQuestion, 'asker' | 'has_upvoted'>>;
  if (!list.length) return [];

  const askerIds = [...new Set(list.map(r => r.asker_id))];
  const [profilesRes, upvotesRes] = await Promise.allSettled([
    supabase.from('profiles').select('id, username, display_name, avatar_color').in('id', askerIds),
    (async () => {
      const uid = await getSessionUserId();
      if (!uid) return { data: [] as { question_id: string }[] };
      return supabase
        .from('office_hour_question_upvotes')
        .select('question_id')
        .eq('user_id', uid)
        .in('question_id', list.map(r => r.id));
    })(),
  ]);

  const pById = new Map<string, { username: string; display_name: string; avatar_color: string }>();
  if (profilesRes.status === 'fulfilled') {
    for (const p of (profilesRes.value.data as Array<{ id: string; username: string; display_name: string; avatar_color: string }> | null) ?? []) {
      pById.set(p.id, p);
    }
  }
  const upvoted = new Set<string>(
    (upvotesRes.status === 'fulfilled' ? upvotesRes.value.data ?? [] : []).map((r: { question_id: string }) => r.question_id),
  );

  return list.map(r => ({
    ...r,
    asker: pById.get(r.asker_id),
    has_upvoted: upvoted.has(r.id),
  }));
}

export async function submitOfficeHourQuestion(officeHourId: string, question: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.from('office_hour_questions').insert({
    office_hour_id: officeHourId,
    asker_id: uid,
    question: question.trim(),
  });
  if (error) throw error;
}

export async function setOfficeHourQuestionUpvote(questionId: string, on: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (on) {
    const { error } = await supabase.from('office_hour_question_upvotes').insert({ question_id: questionId, user_id: uid });
    if (error && !error.message.includes('duplicate')) throw error;
  } else {
    const { error } = await supabase.from('office_hour_question_upvotes').delete().eq('question_id', questionId).eq('user_id', uid);
    if (error) throw error;
  }
}

// Salons (communities)
export interface Salon {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  cover_color: string;
  topic_tags: string[];
  owner_id: string;
  member_count: number;
  echo_count: number;
  created_at: string;
  /** True when the current viewer is a member (computed client-side). */
  is_member?: boolean;
}

/** Browse list — newest salons first. */
export async function fetchSalons(limit = 30): Promise<Salon[]> {
  const { data, error } = await supabase
    .from('salons')
    .select('id, slug, name, description, cover_color, topic_tags, owner_id, member_count, echo_count, created_at')
    .order('member_count', { ascending: false })
    .limit(limit);
  if (error) throw error;
  const list = (data as Salon[]) ?? [];
  // Annotate membership for the current viewer.
  const uid = await getSessionUserId();
  if (!uid || !list.length) return list;
  const ids = list.map(s => s.id);
  const { data: memberRows } = await supabase
    .from('salon_members')
    .select('salon_id')
    .eq('user_id', uid)
    .in('salon_id', ids);
  const memberOf = new Set((memberRows as { salon_id: string }[] ?? []).map(r => r.salon_id));
  return list.map(s => ({ ...s, is_member: memberOf.has(s.id) }));
}

/** Single salon by slug (for the salon detail page). */
export async function fetchSalonBySlug(slug: string): Promise<Salon | null> {
  const { data, error } = await supabase
    .from('salons')
    .select('id, slug, name, description, cover_color, topic_tags, owner_id, member_count, echo_count, created_at')
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    captureException(error, { tags: { module: 'supabaseEchoApi', fn: 'fetchSalonBySlug' } });
    return null;
  }
  if (!data) return null;
  const uid = await getSessionUserId();
  let is_member = false;
  if (uid) {
    const { data: m } = await supabase
      .from('salon_members')
      .select('salon_id')
      .eq('salon_id', (data as Salon).id)
      .eq('user_id', uid)
      .maybeSingle();
    is_member = !!m;
  }
  return { ...(data as Salon), is_member };
}

/** Create a salon. Owner is auto-added as the first member by DB trigger. */
export async function createSalon(input: {
  name: string;
  slug: string;
  description?: string;
  cover_color?: string;
  topic_tags?: string[];
}): Promise<Salon> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const slug = input.slug.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
  if (slug.length < 3) throw new Error('Slug must be at least 3 characters');
  const { data, error } = await supabase
    .from('salons')
    .insert({
      slug,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      cover_color: input.cover_color || '#7C3AED',
      topic_tags: input.topic_tags ?? [],
      owner_id: uid,
    })
    .select('id, slug, name, description, cover_color, topic_tags, owner_id, member_count, echo_count, created_at')
    .single();
  if (error) throw error;
  return data as Salon;
}

/** Toggle membership. */
export async function setSalonMembership(salonId: string, join: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (join) {
    const { error } = await supabase
      .from('salon_members')
      .insert({ salon_id: salonId, user_id: uid });
    if (error && !error.message.includes('duplicate')) throw error;
  } else {
    const { error } = await supabase
      .from('salon_members')
      .delete()
      .eq('salon_id', salonId)
      .eq('user_id', uid);
    if (error) throw error;
  }
}

/** Fetch echoes scoped to a salon. Re-uses the same mapping as the global feed. */
export async function fetchSalonEchoes(salonId: string, limit = 30): Promise<FeedItem[]> {
  const { data: rows, error } = await supabase
    .from('public_echoes')
    .select(ECHO_SELECT)
    .eq('salon_id', salonId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  const list = (rows ?? []) as SupabaseEchoRow[];
  if (!list.length) return [];
  const authorIds = [...new Set(list.map(r => r.author_id))];
  const { data: profiles } = await supabase.from('profiles').select(PROFILE_SELECT).in('id', authorIds);
  const profileById = new Map((profiles as SupabaseProfileRow[] ?? []).map(p => [p.id, p]));
  const empty = new Set<string>();
  return list.map(r => mapEchoRowToFeedItem(r, profileById.get(r.author_id), empty, empty, empty));
}

// Daily Question (BeReal-style ritual)
export interface DailyQuestion {
  id: string;
  active_date: string;
  question: string;
}

/** The curated reaction set for daily answers — earnest, not performative. */
export const DAILY_REACTIONS = ['❤️', '🔥', '💡', '👏', '🤔'] as const;
export type DailyReaction = (typeof DAILY_REACTIONS)[number];

export interface DailyAnswerWithAuthor {
  id: string;
  question_id: string;
  user_id: string;
  answer: string;
  echo_id: string | null;
  created_at: string;
  author: {
    username: string;
    display_name: string;
    avatar_color: string;
    avatar_url?: string | null;
    is_verified: boolean;
  };
  /** Reaction tallies for this answer, and which the viewer has given. */
  reactions: { emoji: string; count: number }[];
  myReactions: string[];
}

/** Fetch today's daily question. Returns null when the seed is exhausted. */
export async function fetchTodaysDailyQuestion(): Promise<DailyQuestion | null> {
  // Self-healing: ensure_daily_question materializes today's row from the
  // question bank if the pre-filled schedule ever runs out, so the ritual can
  // never go empty. Falls back to a plain read if the RPC is unavailable.
  const { data, error } = await supabase.rpc('ensure_daily_question');
  if (!error && data) {
    const row = (Array.isArray(data) ? data[0] : data) as DailyQuestion | undefined;
    if (row) return row;
  }
  if (error) {
    captureException(error, { tags: { module: 'supabaseEchoApi', fn: 'fetchDailyQuestion' } });
  }
  const today = new Date().toISOString().slice(0, 10);
  const { data: fallback } = await supabase
    .from('daily_questions')
    .select('id, active_date, question')
    .eq('active_date', today)
    .maybeSingle();
  return (fallback as DailyQuestion) ?? null;
}

/** Fetch the viewer's answer (if any) to a given daily question. */
export async function fetchOwnDailyAnswer(questionId: string): Promise<string | null> {
  const uid = await getSessionUserId();
  if (!uid) return null;
  const { data, error } = await supabase
    .from('daily_answers')
    .select('answer')
    .eq('question_id', questionId)
    .eq('user_id', uid)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { answer: string }).answer;
}

/**
 * The viewer's consecutive-day Daily Question streak. Joins each of the
 * viewer's answers to its question's `active_date` and counts the unbroken
 * run ending today/yesterday. Returns 0 for signed-out or on error.
 */
export async function fetchDailyAnswerStreak(): Promise<number> {
  const uid = await getSessionUserId();
  if (!uid) return 0;
  const { data, error } = await supabase
    .from('daily_answers')
    .select('question:daily_questions!inner(active_date)')
    .eq('user_id', uid);
  if (error || !data) return 0;
  const keys = (data as Array<{ question: { active_date: string } | { active_date: string }[] | null }>)
    .flatMap((r) => {
      const q = r.question;
      if (!q) return [] as string[];
      return Array.isArray(q) ? q.map((x) => x.active_date) : [q.active_date];
    });
  return computeDayStreak(keys);
}

/** Submit (or replace) the viewer's answer to a daily question. */
export async function submitDailyAnswer(questionId: string, answer: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const trimmed = answer.trim();
  if (!trimmed) throw new Error('Answer cannot be empty');
  const { data, error } = await supabase
    .from('daily_answers')
    .upsert(
      { question_id: questionId, user_id: uid, answer: trimmed, embedding: null },
      { onConflict: 'question_id,user_id' },
    )
    .select('id')
    .single();
  if (error) throw error;
  // Bump the daily-answer quest. Best-effort.
  bumpQuestProgress('daily_answer').catch(() => undefined);
  // Embed the answer so it can be ranked by divergence. Fire-and-forget; the
  // embedding is nulled above on edit so a stale vector never lingers.
  const answerId = (data as { id: string } | null)?.id;
  if (answerId) triggerEmbedDailyAnswer(answerId).catch(() => undefined);
}

/**
 * Asks the embed-daily-answer edge function to compute and persist the
 * embedding for a daily answer. Best-effort — divergence ranking simply
 * omits answers that haven't been embedded yet.
 */
export async function triggerEmbedDailyAnswer(answerId: string): Promise<void> {
  try {
    await supabase.functions.invoke('embed-daily-answer', { body: { answer_id: answerId } });
  } catch {
    // Embedding is opportunistic; ranking excludes missing vectors.
  }
}

/** Fetch all answers for a given daily question, with author profile snippets.
 *  Reveal-after-answer is enforced client-side — callers should pass the viewer's
 *  own answer state and only render this list when the viewer has answered.
 *  `onlyUserIds`, when given, scopes the feed to those authors (e.g. Following). */
export async function fetchDailyAnswers(
  questionId: string,
  limit = 100,
  onlyUserIds?: string[],
): Promise<DailyAnswerWithAuthor[]> {
  if (onlyUserIds && onlyUserIds.length === 0) return [];
  let query = supabase
    .from('daily_answers')
    .select('id, question_id, user_id, answer, echo_id, created_at')
    .eq('question_id', questionId);
  if (onlyUserIds) query = query.in('user_id', onlyUserIds);
  const { data: rows, error } = await query
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  const list = (rows ?? []) as Array<{
    id: string; question_id: string; user_id: string; answer: string;
    echo_id: string | null; created_at: string;
  }>;
  if (!list.length) return [];

  const authorIds = [...new Set(list.map(r => r.user_id))];
  const answerIds = list.map(r => r.id);
  const uid = await getSessionUserId();
  const [{ data: profiles }, { data: reactionRows }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, username, display_name, avatar_color, avatar_url, is_verified')
      .in('id', authorIds),
    supabase
      .from('daily_answer_reactions')
      .select('answer_id, emoji, user_id')
      .in('answer_id', answerIds),
  ]);
  const profileById = new Map((profiles as Array<{
    id: string; username: string; display_name: string; avatar_color: string;
    avatar_url?: string | null; is_verified: boolean;
  }> ?? []).map(p => [p.id, p]));

  // Aggregate reaction counts per answer, and note the viewer's own reactions.
  const countsByAnswer = new Map<string, Map<string, number>>();
  const mineByAnswer = new Map<string, Set<string>>();
  for (const row of (reactionRows as Array<{ answer_id: string; emoji: string; user_id: string }> ?? [])) {
    const counts = countsByAnswer.get(row.answer_id) ?? new Map<string, number>();
    counts.set(row.emoji, (counts.get(row.emoji) ?? 0) + 1);
    countsByAnswer.set(row.answer_id, counts);
    if (uid && row.user_id === uid) {
      const mine = mineByAnswer.get(row.answer_id) ?? new Set<string>();
      mine.add(row.emoji);
      mineByAnswer.set(row.answer_id, mine);
    }
  }

  return list.map((r) => {
    const profile = profileById.get(r.user_id);
    const counts = countsByAnswer.get(r.id);
    return {
      id: r.id,
      question_id: r.question_id,
      user_id: r.user_id,
      answer: r.answer,
      echo_id: r.echo_id,
      created_at: r.created_at,
      author: {
        username: profile?.username ?? 'unknown',
        display_name: profile?.display_name ?? profile?.username ?? 'unknown',
        avatar_color: profile?.avatar_color ?? '#3B82F6',
        avatar_url: profile?.avatar_url ?? null,
        is_verified: profile?.is_verified ?? false,
      },
      reactions: counts ? [...counts.entries()].map(([emoji, count]) => ({ emoji, count })) : [],
      myReactions: [...(mineByAnswer.get(r.id) ?? [])],
    };
  });
}

/** Fetch daily answers only from people the viewer follows. Returns [] when
 *  signed out or following no one. */
export async function fetchFollowingDailyAnswers(questionId: string, limit = 100): Promise<DailyAnswerWithAuthor[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('follows')
    .select('following_id')
    .eq('follower_id', uid);
  if (error) return [];
  const ids = (data as Array<{ following_id: string }> ?? []).map(r => r.following_id);
  return fetchDailyAnswers(questionId, limit, ids);
}

/**
 * Toggle the viewer's reaction on a daily answer. Insert-or-delete on the
 * unique (answer_id, user_id, emoji); the insert fires fn_daily_reaction_notify,
 * which notifies the author (and pushes). Returns the new on/off state.
 */
export async function toggleDailyAnswerReaction(answerId: string, emoji: string): Promise<boolean> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { data: existing } = await supabase
    .from('daily_answer_reactions')
    .select('id')
    .eq('answer_id', answerId)
    .eq('user_id', uid)
    .eq('emoji', emoji)
    .maybeSingle();
  if (existing) {
    const { error } = await supabase
      .from('daily_answer_reactions')
      .delete()
      .eq('id', (existing as { id: string }).id);
    if (error) throw error;
    return false;
  }
  const { error } = await supabase
    .from('daily_answer_reactions')
    .insert({ answer_id: answerId, user_id: uid, emoji });
  if (error) throw error;
  bumpQuestProgress('daily_react').catch(() => undefined);
  return true;
}

/** A daily answer plus how far it diverges from the day's consensus take. */
export type DivergentDailyAnswer = DailyAnswerWithAuthor & {
  /** Cosine distance from the consensus centroid, normalised to a 0–100 "divergence" readout. */
  divergence: number;
};

interface DivergentDailyAnswerRow {
  id: string;
  user_id: string;
  answer: string;
  echo_id: string | null;
  created_at: string;
  username: string | null;
  display_name: string | null;
  avatar_color: string | null;
  avatar_url: string | null;
  is_verified: boolean | null;
  divergence: number | null;
}

/**
 * Fetch the day's answers ranked by embedding divergence — the takes that sit
 * furthest from the consensus float to the top. Excludes the viewer's own
 * answer and anyone they block/mute. Returns [] until at least a couple of
 * answers have been embedded by the embed-daily-answer function.
 */
export async function fetchDivergentDailyAnswers(questionId: string, limit = 30): Promise<DivergentDailyAnswer[]> {
  const uid = await getSessionUserId();
  const { data, error } = await supabase.rpc('get_divergent_daily_answers', {
    p_question_id: questionId,
    p_viewer_id: uid,
    p_limit: limit,
  });
  if (error) throw error;
  const rows = (data ?? []) as DivergentDailyAnswerRow[];
  return rows.map((r) => ({
    id: r.id,
    question_id: questionId,
    user_id: r.user_id,
    answer: r.answer,
    echo_id: r.echo_id,
    created_at: r.created_at,
    author: {
      username: r.username ?? 'unknown',
      display_name: r.display_name ?? r.username ?? 'unknown',
      avatar_color: r.avatar_color ?? '#3B82F6',
      avatar_url: r.avatar_url ?? null,
      is_verified: r.is_verified ?? false,
    },
    reactions: [],
    myReactions: [],
    // cosine distance is 0..2; map to a friendlier 0–100 readout (1.0 distance ≈ orthogonal ≈ 50).
    divergence: Math.max(0, Math.min(100, Math.round(((r.divergence ?? 0) / 2) * 100))),
  }));
}

// User search & mentions
/** Lightweight profile snippet returned by user search (cheaper than a full SupabaseProfileRow). */
export interface UserSearchHit {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  avatar_url?: string | null;
  is_verified: boolean;
}

/** Search profiles by username prefix or display-name substring. */
export async function searchRemoteUsers(query: string, limit = 8): Promise<UserSearchHit[]> {
  const q = query.trim().replace(/^@+/, '');
  if (!q) return [];
  await checkRemoteAppRateLimit('search_users_minute', 40, 60);
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_color, avatar_url, is_verified')
    .or(`username.ilike.${escPg(q)}%,display_name.ilike.%${escPg(q)}%`)
    .eq('hidden_from_discovery', false)
    .order('follower_count', { ascending: false })
    .limit(limit);
  if (error) {
    captureException(error, { tags: { module: 'supabaseEchoApi', fn: 'searchUsers' } });
    return [];
  }
  return (data as UserSearchHit[]) ?? [];
}

/** Extract @-mentions from a free-form text (echo body, comment, etc). Returns unique lowercase usernames. */
export function parseMentions(text: string): string[] {
  const m = text.match(/@([a-zA-Z0-9_]{2,32})/g);
  if (!m) return [];
  const set = new Set(m.map(s => s.slice(1).toLowerCase()));
  return [...set];
}

/** Insert echo_mentions rows for the given echo, resolving usernames to IDs. */
export async function insertEchoMentions(echoId: string, usernames: string[]): Promise<void> {
  if (!usernames.length) return;
  const { data: profiles, error } = await supabase
    .from('profiles')
    .select('id, username')
    .in('username', usernames);
  if (error) {
    captureException(error, { tags: { module: 'supabaseEchoApi', fn: 'insertEchoMentions.resolve' } });
    return;
  }
  const rows = (profiles ?? []).map(p => ({ echo_id: echoId, mentioned_user_id: p.id }));
  if (!rows.length) return;
  const { error: insErr } = await supabase.from('echo_mentions').insert(rows);
  // Duplicates are fine — PK on (echo_id, mentioned_user_id).
  if (insErr && !insErr.message.includes('duplicate')) {
    captureException(insErr, { tags: { module: 'supabaseEchoApi', fn: 'insertEchoMentions.insert' } });
  }
}

/** Insert comment_mentions rows for the given comment. */
export async function insertCommentMentions(commentId: string, usernames: string[]): Promise<void> {
  if (!usernames.length) return;
  const { data: profiles, error } = await supabase
    .from('profiles')
    .select('id, username')
    .in('username', usernames);
  if (error) {
    captureException(error, { tags: { module: 'supabaseEchoApi', fn: 'insertCommentMentions.resolve' } });
    return;
  }
  const rows = (profiles ?? []).map(p => ({ comment_id: commentId, mentioned_user_id: p.id }));
  if (!rows.length) return;
  const { error: insErr } = await supabase.from('comment_mentions').insert(rows);
  if (insErr && !insErr.message.includes('duplicate')) {
    captureException(insErr, { tags: { module: 'supabaseEchoApi', fn: 'insertCommentMentions.insert' } });
  }
}

/** Set the viewer's current mood — auto-expires 24h from now. Clears the mood when text is empty. */
export async function setRemoteMood(mood: string | null): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const trimmed = mood?.trim() ? mood.trim().slice(0, 60) : null;
  const expiresAt = trimmed ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null;
  const { error } = await supabase
    .from('profiles')
    .update({ mood: trimmed, mood_expires_at: expiresAt })
    .eq('id', uid);
  if (error) throw error;
}

export async function upsertRemoteProfileOnSignIn(username: string, displayName: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.from('profiles').upsert(
    {
      id: uid,
      username: username.trim().toLowerCase(),
      display_name: displayName.trim() || username.trim(),
    },
    { onConflict: 'id' }
  );
  if (error) throw error;
}

// Notifications
/**
 * One page of notifications, newest first.
 *
 * Was a bare `.limit(50)` with no offset, so anything older than the fiftieth
 * was unreachable — not empty, not paged, simply absent. `range` is inclusive
 * at both ends, hence the -1.
 */
export async function fetchRemoteNotifications(
  { offset = 0, limit = NOTIFICATIONS_PAGE_SIZE }: { offset?: number; limit?: number } = {},
): Promise<import('../types').Notification[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('notifications')
    .select('id, type, actor_id, target_kind, target_id, preview, read_at, created_at')
    .eq('user_id', uid)
    .is('dismissed_at', null)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const actorIds = [...new Set(rows.map((r: { actor_id: string | null }) => r.actor_id).filter(Boolean))] as string[];

  // Echo-targeting notifications (like/comment/reaction/…) — pull the target
  // echo's title/prompt so the row can show *which* echo it was about.
  const ECHO_TARGETS = new Set(['like', 'comment', 'reaction', 'repost', 'quote', 'bookmark', 'mention']);
  const echoIds = [...new Set(
    rows.filter((r: { type: string; target_id: string | null }) => ECHO_TARGETS.has(r.type) && r.target_id)
      .map((r: { target_id: string | null }) => r.target_id),
  )] as string[];

  const [{ data: profiles }, echoRes] = await Promise.all([
    supabase.from('profiles').select(PROFILE_SELECT).in('id', actorIds),
    echoIds.length
      ? supabase.from('public_echoes').select('id, title, prompt, response').in('id', echoIds)
      : Promise.resolve({ data: [] as { id: string; title: string | null; prompt: string | null; response: string | null }[] }),
  ]);
  const profileById = new Map((profiles as SupabaseProfileRow[] ?? []).map(p => [p.id, p]));
  const echoPreviewById = new Map(
    ((echoRes.data as { id: string; title: string | null; prompt: string | null; response: string | null }[] | null) ?? [])
      // An uncaptioned photo saved before 2026-12 has 'Photo post' in both title and prompt: preview nothing rather than that.
      .map(e => [e.id, (withoutPlaceholderCaption(e.title) || withoutPlaceholderCaption(e.prompt) || e.response || '').trim().slice(0, 120)]),
  );

  return rows.map((r: {
    id: string; type: string; actor_id: string | null; target_kind: string | null;
    target_id: string | null; preview: string | null; read_at: string | null; created_at: string;
  }) => {
    const actor = r.actor_id ? profileById.get(r.actor_id) : undefined;
    const echoPreview = r.target_id ? echoPreviewById.get(r.target_id) : undefined;
    return {
      id: r.id,
      type: r.type as import('../types').Notification['type'],
      fromUserId: r.actor_id ?? '',
      fromUsername: actor?.username ?? 'echo',
      fromDisplayName: actor?.display_name || actor?.username || 'EchoX',
      fromAvatarColor: actor?.avatar_color || '#3B82F6',
      fromAvatarUrl: actor?.avatar_url ?? undefined,
      targetId: r.target_id ?? undefined,
      // A new-post notification stored its own copy of the caption, so an old uncaptioned
      // photo's notification carries 'Photo post' here too.
      targetPreview: withoutPlaceholderCaption(r.preview) || undefined,
      targetEchoPreview: echoPreview || undefined,
      isRead: r.read_at !== null,
      createdAt: r.created_at,
    };
  });
}

export async function markRemoteNotificationRead(notificationId: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { error } = await supabase
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', notificationId)
    .eq('user_id', uid);
  // Background op — log rather than throw (a refetch reconciles the badge).
  if (error) captureException(error, { tags: { fn: 'markRemoteNotificationRead' } });
}

/**
 * Hide one notification from the list.
 *
 * Soft: the row stays and `dismissed_at` is set, because the table has no
 * DELETE policy and push-fanout reads it as history. The user_id filter is not
 * redundant with RLS — it keeps a mistyped id from being a silent no-op that
 * looks like success.
 */
export async function dismissRemoteNotification(notificationId: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { error } = await supabase
    .from('notifications')
    .update({ dismissed_at: new Date().toISOString() })
    .eq('id', notificationId)
    .eq('user_id', uid);
  if (error) throw error;
}

/**
 * Clear a conversation's DM notifications from the inbox once its thread has
 * been opened: the messages themselves are the thing now on screen. Soft, like
 * dismissRemoteNotification, and background: a failure is logged, not thrown.
 */
export async function dismissConversationNotifications(conversationId: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('notifications')
    .update({ read_at: now, dismissed_at: now })
    .eq('user_id', uid)
    .eq('type', 'dm')
    .eq('target_id', conversationId)
    .is('dismissed_at', null);
  if (error) captureException(error, { tags: { fn: 'dismissConversationNotifications' } });
}

export async function markAllRemoteNotificationsRead(): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { error } = await supabase
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', uid)
    .is('read_at', null);
  if (error) captureException(error, { tags: { fn: 'markAllRemoteNotificationsRead' } });
}

// Search
export async function searchRemoteProfiles(query: string): Promise<import('../types').User[]> {
  const q = query.trim();
  if (!q) return [];
  await checkRemoteAppRateLimit('search_profiles_minute', 40, 60);
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .or(`username.ilike.%${escPg(q)}%,display_name.ilike.%${escPg(q)}%`)
    .limit(20);
  if (error) throw error;
  return (data as SupabaseProfileRow[] ?? []).map(p => ({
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
    createdAt: p.created_at,
  }));
}

export async function searchRemoteEchoes(query: string): Promise<import('../types').FeedItem[]> {
  const q = query.trim();
  if (!q) return [];
  await checkRemoteAppRateLimit('search_echoes_minute', 40, 60);
  // Strip leading # for hashtag searches
  const bare = q.startsWith('#') ? q.slice(1) : q;
  const { data: rows, error } = await supabase
    .from('public_echoes')
    .select(ECHO_SELECT)
    .or(`title.ilike.%${escPg(bare)}%,prompt.ilike.%${escPg(bare)}%,response.ilike.%${escPg(bare)}%`)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) throw error;
  const list = rows as SupabaseEchoRow[] ?? [];
  if (list.length === 0) return [];

  const authorIds = [...new Set(list.map(r => r.author_id))];
  const { data: profiles } = await supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('id', authorIds);
  const profileById = new Map((profiles as SupabaseProfileRow[] ?? []).map(p => [p.id, p]));

  const uid = await getSessionUserId();
  const echoIds = list.map(r => r.id);
  const [likesRes, bookmarksRes, repostsRes] = await Promise.all([
    uid ? supabase.from('echo_likes').select('echo_id').in('echo_id', echoIds).eq('user_id', uid) : Promise.resolve({ data: [] }),
    uid ? supabase.from('echo_bookmarks').select('echo_id').in('echo_id', echoIds).eq('user_id', uid) : Promise.resolve({ data: [] }),
    uid ? supabase.from('echo_reposts').select('echo_id').in('echo_id', echoIds).eq('user_id', uid) : Promise.resolve({ data: [] }),
  ]);
  const likedSet = new Set<string>((likesRes.data ?? []).map((r: { echo_id: string }) => r.echo_id));
  const bookmarkedSet = new Set<string>((bookmarksRes.data ?? []).map((r: { echo_id: string }) => r.echo_id));
  const repostedSet = new Set<string>((repostsRes.data ?? []).map((r: { echo_id: string }) => r.echo_id));

  return list.map(r => mapEchoRowToFeedItem(r, profileById.get(r.author_id), likedSet, bookmarkedSet, repostedSet));
}

// Edit Echo
export async function updateRemoteEcho(
  echoId: string,
  updates: { title?: string; prompt?: string; response?: string; media_urls?: string[] } & Partial<PostMusicColumns>
): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('public_echoes')
    .update(updates)
    .eq('id', echoId)
    .eq('author_id', uid);
  if (error) throw error;
}

/** Delete one of the signed-in user's own echoes on the server. */
export async function deleteRemoteEcho(echoId: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('public_echoes')
    .delete()
    .eq('id', echoId)
    .eq('author_id', uid);
  if (error) throw error;
}

// Direct Messages
export interface RemoteConversation {
  id: string;
  otherUserId: string | null;
  otherUsername: string;
  otherDisplayName: string;
  otherAvatarColor: string;
  otherAvatarUrl: string | null;
  otherLastSeenAt: string | null;
  isGroup: boolean;
  groupTitle: string | null;
  groupAvatarColor: string | null;
  memberCount: number;
  lastMessage: string | null;
  lastMessageAt: string | null;
  lastMessageKind: string;
  unreadCount: number;
  pinnedMessage: { id: string; content: string | null; kind: string } | null;
  muted: boolean;
  archived: boolean;
  markedUnread?: boolean;
}

export interface RemoteMessageReaction {
  id: string;
  messageId: string;
  userId: string;
  value: string;
}

export interface RemoteDirectMessage {
  id: string;
  conversationId: string;
  senderId: string;
  content: string | null;
  kind: 'text' | 'echo' | 'image' | 'voice' | 'link';
  createdAt: string;
  readAt: string | null;
  deletedAt: string | null;
  editedAt: string | null;
  sharedEchoId: string | null;
  mediaUrl: string | null;
  replyToId: string | null;
  replyToContent: string | null;
  replyToSenderId: string | null;
  replyToKind: string | null;
  replyToDeleted: boolean;
  reactions: RemoteMessageReaction[];
  /** Sealed end-to-end. The UI shows a lock; this comes from the row, not from intent. */
  encrypted?: boolean;
  /** Sealed but unreadable here: no_key = sent before this device existed; failed = did not authenticate. */
  unreadable?: 'no_key' | 'failed' | null;
}

/** The list row for a sealed message, which the server cannot preview. The row draws a lock beside it. */
export const SEALED_PREVIEW = 'Encrypted message';

function dmPreviewText(kind: string | null | undefined, text: string | null | undefined): string | null {
  // The list draws the camera itself; prefixing an emoji made photo rows read
  // "Photo · 📷 Photo" next to a camera icon.
  if (kind === 'image') return text?.trim() ? text.trim() : 'Photo';
  if (kind === 'voice') return 'Voice message';
  if (kind === 'echo') return 'Shared post';
  if (kind === 'link') {
    try {
      const parsed = JSON.parse(text ?? '{}') as Record<string, unknown>;
      if (parsed.type === 'contact') return `Contact: ${String(parsed.displayName ?? parsed.username ?? 'Profile')}`;
      return String(parsed.title ?? parsed.url ?? 'Link');
    } catch {
      return text ?? 'Link';
    }
  }
  // A sealed message's preview is null on the server by design (see
  // fn_sync_conv_last_message); say so rather than show an empty row.
  return text ?? (kind === 'text' ? SEALED_PREVIEW : null);
}

/** Upsert a dm_conversation row and return its UUID. Does NOT send a message. */
export async function getOrCreateRemoteConversation(recipientId: string): Promise<string> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const resolvedRecipientId = await resolveProfileId(recipientId);
  if (resolvedRecipientId === uid) throw new Error('Cannot message yourself');

  const { data, error } = await supabase.rpc('get_or_create_dm_conversation', {
    p_recipient_id: resolvedRecipientId,
  });
  if (error) throw error;
  return data as string;
}

export async function createRemoteGroupConversation(title: string, memberIds: string[]): Promise<string> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const uniqueMembers = Array.from(new Set(memberIds.filter(id => id && id !== uid))).slice(0, 31);
  if (uniqueMembers.length < 1) throw new Error('Choose at least one member');

  const { data, error } = await supabase.rpc('create_group_conversation', {
    p_title: title.trim() || 'Group chat',
    p_member_ids: uniqueMembers,
  });
  if (error) throw error;
  return data as string;
}

// ── Group admin controls ─────────────────────────────────────────────────────

export type GroupRole = 'admin' | 'member';

export interface GroupMember {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  role: GroupRole;
  joinedAt: string;
}

export async function fetchGroupMembers(conversationId: string): Promise<GroupMember[]> {
  const { data, error } = await supabase.rpc('get_group_members', { p_conversation_id: conversationId });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(r => ({
    userId: r.user_id as string,
    username: (r.username as string | null) ?? 'unknown',
    displayName: (r.display_name as string | null) ?? (r.username as string | null) ?? 'User',
    avatarColor: (r.avatar_color as string | null) ?? '#C65F3F',
    avatarUrl: (r.avatar_url as string | null) ?? null,
    role: (r.role as GroupRole) ?? 'member',
    joinedAt: r.joined_at as string,
  }));
}

export async function addGroupMembers(conversationId: string, memberIds: string[]): Promise<void> {
  const ids = Array.from(new Set(memberIds.filter(Boolean)));
  if (ids.length === 0) return;
  const { error } = await supabase.rpc('add_group_members', { p_conversation_id: conversationId, p_member_ids: ids });
  if (error) throw new Error(error.message);
}

export async function removeGroupMember(conversationId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc('remove_group_member', { p_conversation_id: conversationId, p_user_id: userId });
  if (error) throw new Error(error.message);
}

export async function setGroupMemberRole(conversationId: string, userId: string, role: GroupRole): Promise<void> {
  const { error } = await supabase.rpc('set_group_member_role', { p_conversation_id: conversationId, p_user_id: userId, p_role: role });
  if (error) throw new Error(error.message);
}

export async function updateGroupMeta(conversationId: string, title: string, avatarColor?: string): Promise<void> {
  const { error } = await supabase.rpc('update_group_meta', {
    p_conversation_id: conversationId,
    p_title: title,
    p_avatar_color: avatarColor ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function leaveGroup(conversationId: string): Promise<void> {
  const { error } = await supabase.rpc('leave_group', { p_conversation_id: conversationId });
  if (error) throw new Error(error.message);
}

async function insertRemoteDMInConversation(
  conversationId: string,
  fields: {
    /** Client-minted row id; retries reuse it (see insertDirectMessage). */
    id?: string;
    kind: DMKind;
    text?: string | null;
    mediaUrl?: string | null;
    sharedEchoId?: string | null;
    replyToId?: string;
  },
): Promise<{ conversationId: string }> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');

  await insertDirectMessage({
    id: fields.id,
    conversationId,
    senderId: uid,
    kind: fields.kind,
    text: fields.text ?? null,
    mediaUrl: fields.mediaUrl ?? null,
    sharedEchoId: fields.sharedEchoId ?? null,
    replyToId: fields.replyToId ?? null,
  });

  return { conversationId };
}

export async function sendRemoteDMToConversation(
  conversationId: string,
  content: string,
  replyToId?: string,
  clientId?: string,
): Promise<{ conversationId: string }> {
  return insertRemoteDMInConversation(conversationId, {
    id: clientId,
    kind: 'text',
    text: content,
    replyToId,
  });
}

/** Upsert a conversation (order user_a < user_b per DB check) and insert a message.
 *  The DB trigger handles updating last_message_at / last_message_text. */
export async function sendRemoteDM(
  recipientId: string,
  content: string,
  replyToId?: string,
  clientId?: string,
): Promise<{ conversationId: string }> {
  const conversationId = await getOrCreateRemoteConversation(recipientId);
  return insertRemoteDMInConversation(conversationId, { id: clientId, kind: 'text', text: content, replyToId });
}

export async function sendRemoteDMLink(
  recipientId: string,
  url: string,
  title?: string,
  subtitle?: string,
  replyToId?: string,
): Promise<{ conversationId: string }> {
  const conversationId = await getOrCreateRemoteConversation(recipientId);
  return sendRemoteDMLinkToConversation(conversationId, url, title, subtitle, replyToId);
}

export async function sendRemoteDMLinkToConversation(
  conversationId: string,
  url: string,
  title?: string,
  subtitle?: string,
  replyToId?: string,
): Promise<{ conversationId: string }> {
  return insertRemoteDMInConversation(conversationId, {
    kind: 'link',
    text: JSON.stringify({ url, title: title ?? url, subtitle }),
    replyToId,
  });
}

export async function sendRemoteDMContact(
  recipientId: string,
  contact: { userId: string; username: string; displayName: string; avatarColor: string; avatarUrl?: string | null },
  replyToId?: string,
): Promise<{ conversationId: string }> {
  const conversationId = await getOrCreateRemoteConversation(recipientId);
  return sendRemoteDMContactToConversation(conversationId, contact, replyToId);
}

export async function sendRemoteDMContactToConversation(
  conversationId: string,
  contact: { userId: string; username: string; displayName: string; avatarColor: string; avatarUrl?: string | null },
  replyToId?: string,
): Promise<{ conversationId: string }> {
  return insertRemoteDMInConversation(conversationId, {
    kind: 'link',
    text: JSON.stringify({ type: 'contact', ...contact }),
    replyToId,
  });
}

export async function sendRemoteDMEcho(
  recipientId: string,
  echo: { id: string; title: string; preview?: string; author?: string },
  intro?: string,
  replyToId?: string,
): Promise<{ conversationId: string }> {
  const conversationId = await getOrCreateRemoteConversation(recipientId);
  return sendRemoteDMEchoToConversation(conversationId, echo, intro, replyToId);
}

export async function sendRemoteDMEchoToConversation(
  conversationId: string,
  echo: { id: string; title: string; preview?: string; author?: string },
  intro?: string,
  replyToId?: string,
): Promise<{ conversationId: string }> {
  return insertRemoteDMInConversation(conversationId, {
    kind: 'echo',
    text: JSON.stringify({ title: echo.title, preview: echo.preview, author: echo.author, intro }),
    sharedEchoId: echo.id,
    replyToId,
  });
}

/** Edit a sent message (sender only, enforced both here and by RLS). */
export async function editRemoteMessage(messageId: string, content: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  await editDirectMessage(messageId, content, uid);
}

/** Send a photo DM. Uploads to dm-media bucket then inserts an image-kind message. */
export async function sendDMImage(
  recipientId: string,
  uri: string,
  mimeType: string,
  replyToId?: string,
  caption?: string,
): Promise<{ conversationId: string }> {
  const conversationId = await getOrCreateRemoteConversation(recipientId);
  return sendDMImageToConversation(conversationId, uri, mimeType, replyToId, caption);
}

export async function sendDMImageToConversation(
  conversationId: string,
  uri: string,
  mimeType: string,
  replyToId?: string,
  caption?: string,
): Promise<{ conversationId: string }> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');

  const contentType = normalizeImageContentType(mimeType);
  const ext = imageExtFromContentType(contentType);
  const path = `${uid}/${conversationId}/${Date.now()}.${ext}`;

  try {
    await uploadDmMediaToR2(uri, path, contentType);
  } catch (upErr: any) {
    throw new Error(`Image upload failed: ${upErr.message}`);
  }

  const trimmedCaption = caption?.trim();
  try {
    return await insertRemoteDMInConversation(conversationId, {
      kind: 'image',
      mediaUrl: path,
      text: trimmedCaption ? trimmedCaption : null,
      replyToId,
    });
  } catch (e) {
    // Message row failed after the upload — remove the orphaned media.
    await deleteDmMediaFromR2(path);
    throw e;
  }
}

/** Send a voice DM. Uploads the m4a to dm-media, stores duration (s) in text. */
export async function sendDMVoice(
  recipientId: string,
  uri: string,
  durationSec: number,
  replyToId?: string,
): Promise<{ conversationId: string }> {
  const conversationId = await getOrCreateRemoteConversation(recipientId);
  return sendDMVoiceToConversation(conversationId, uri, durationSec, replyToId);
}

export async function sendDMVoiceToConversation(
  conversationId: string,
  uri: string,
  durationSec: number,
  replyToId?: string,
): Promise<{ conversationId: string }> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');

  const path = `${uid}/${conversationId}/${Date.now()}.m4a`;
  try {
    await uploadDmMediaToR2(uri, path, 'audio/mp4');
  } catch (upErr: any) {
    throw new Error(`Voice upload failed: ${upErr.message}`);
  }

  try {
    return await insertRemoteDMInConversation(conversationId, {
      kind: 'voice',
      mediaUrl: path,
      text: String(Math.max(1, Math.round(durationSec))),
      replyToId,
    });
  } catch (e) {
    await deleteDmMediaFromR2(path);
    throw e;
  }
}

/**
 * Forward a message to another user: copy kind/text/media/echo reference into
 * a new message in the target conversation. Media is referenced by path, not
 * re-uploaded. The worker serves a dm-media key only to members of the
 * conversation named in the key, so a forwarded photo or voice note does not
 * load for the new recipient (it is not readable by them, by design).
 */
export async function forwardDMMessage(
  messageId: string,
  recipientId: string,
): Promise<{ conversationId: string }> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');

  const { data: src, error: srcErr } = await supabase
    .from('direct_messages')
    .select(`id, conversation_id, sender_id, kind, text, media_url, shared_echo_id, deleted_at, ${SEALED_COLUMNS}`)
    .eq('id', messageId)
    .single();
  if (srcErr || !src) throw new Error('Message not found');
  if (src.deleted_at) throw new Error('Message was deleted');

  // A sealed message is opened here and re-sealed for the new recipient; it is
  // never copied as ciphertext, which only its original devices could read.
  const readable = (await readDirectMessages([src as SealedRow], uid)).get(src.id as string);
  if (readable?.unreadable) throw new Error('This message can’t be forwarded from this device');

  const conversationId = await getOrCreateRemoteConversation(recipientId);
  await insertDirectMessage({
    conversationId,
    senderId: uid,
    kind: src.kind as DMKind,
    text: readable?.text ?? null,
    mediaUrl: (src.media_url as string | null) ?? null,
    sharedEchoId: (src.shared_echo_id as string | null) ?? null,
  });
  return { conversationId };
}

/** Set or clear the pinned message for a conversation. */
export async function pinDMMessage(
  conversationId: string,
  messageId: string | null,
): Promise<void> {
  const { error } = await supabase
    .from('dm_conversations')
    .update({ pinned_message_id: messageId })
    .eq('id', conversationId);
  if (error) throw error;
}

/** Fetch all conversations via RPC (correct last message + real unread count). */
export async function fetchRemoteConversations(): Promise<RemoteConversation[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];

  const [{ data, error }, prefsRes] = await Promise.all([
    supabase.rpc('get_dm_conversations', { p_user_id: uid }),
    supabase.from('dm_prefs').select('conversation_id, muted, archived, marked_unread, nicknames').eq('user_id', uid),
  ]);
  if (error) throw error;
  type PrefRow = { conversation_id: string; muted: boolean; archived: boolean; marked_unread?: boolean; nicknames?: Record<string, string> };
  const prefs = new Map(
    ((prefsRes.data ?? []) as PrefRow[]).map(p => [p.conversation_id, p]),
  );

  return ((data ?? []) as Record<string, unknown>[]).map(r => {
    const p = prefs.get(r.id as string);
    const otherUserId = (r.other_user_id as string | null) ?? null;
    const baseName = (r.is_group ? (r.group_title as string | null) : (r.other_display_name as string | null)) ?? (r.other_username as string | null) ?? 'User';
    const nickname = !r.is_group && otherUserId ? p?.nicknames?.[otherUserId] : undefined;
    return {
    id: r.id as string,
    otherUserId,
    otherUsername: (r.other_username as string | null) ?? (r.is_group ? 'group' : 'unknown'),
    otherDisplayName: nickname || baseName,
    otherAvatarColor: (r.is_group ? (r.group_avatar_color as string | null) : (r.other_avatar_color as string | null)) ?? '#C65F3F',
    otherAvatarUrl: r.is_group ? null : ((r.other_avatar_url as string | null) ?? null),
    otherLastSeenAt: (r.other_last_seen_at as string | null) ?? null,
    isGroup: !!r.is_group,
    groupTitle: (r.group_title as string | null) ?? null,
    groupAvatarColor: (r.group_avatar_color as string | null) ?? null,
    memberCount: Number(r.member_count ?? (r.is_group ? 1 : 2)),
    lastMessage: dmPreviewText(r.last_message_kind as string | null, r.last_message_text as string | null),
    lastMessageAt: (r.last_message_at as string | null) ?? null,
    lastMessageKind: (r.last_message_kind as string | null) ?? 'text',
    unreadCount: Number(r.unread_count ?? 0),
    pinnedMessage: null,
    muted: p?.muted ?? false,
    archived: p?.archived ?? false,
    markedUnread: p?.marked_unread ?? false,
    };
  });
}

/** Per-conversation preferences for the current user (Chat Details). */
export interface ConversationPrefs {
  muted: boolean;
  archived: boolean;
  mutedUntil: string | null;
  nicknames: Record<string, string>;
  theme: string | null;
  quickReaction: string | null;
  markedUnread: boolean;
  disappearingSeconds: number;
}

export type ConversationPrefPatch = {
  muted?: boolean;
  archived?: boolean;
  muted_until?: string | null;
  nicknames?: Record<string, string>;
  theme?: string | null;
  quick_reaction?: string | null;
  marked_unread?: boolean;
  disappearing_seconds?: number;
};

/** Set preferences for a conversation (per current user). */
export async function setDMPref(
  conversationId: string,
  patch: ConversationPrefPatch,
): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('dm_prefs')
    .upsert(
      { conversation_id: conversationId, user_id: uid, ...patch, updated_at: new Date().toISOString() },
      { onConflict: 'conversation_id,user_id' },
    );
  if (error) throw error;
}

/** Fetch all of the current user's preferences for one conversation. */
export async function fetchConversationPrefs(conversationId: string): Promise<ConversationPrefs> {
  const empty: ConversationPrefs = {
    muted: false, archived: false, mutedUntil: null, nicknames: {},
    theme: null, quickReaction: null, markedUnread: false, disappearingSeconds: 0,
  };
  const uid = await getSessionUserId();
  if (!uid) return empty;
  const { data } = await supabase
    .from('dm_prefs')
    .select('muted, archived, muted_until, nicknames, theme, quick_reaction, marked_unread, disappearing_seconds')
    .eq('conversation_id', conversationId)
    .eq('user_id', uid)
    .maybeSingle();
  if (!data) return empty;
  const r = data as Record<string, unknown>;
  return {
    muted: !!r.muted,
    archived: !!r.archived,
    mutedUntil: (r.muted_until as string | null) ?? null,
    nicknames: (r.nicknames as Record<string, string> | null) ?? {},
    theme: (r.theme as string | null) ?? null,
    quickReaction: (r.quick_reaction as string | null) ?? null,
    markedUnread: !!r.marked_unread,
    disappearingSeconds: (r.disappearing_seconds as number | null) ?? 0,
  };
}

/** Fetch a single conversation by UUID (used when local store doesn't have it). */
export async function fetchConversationById(conversationId: string): Promise<RemoteConversation | null> {
  const uid = await getSessionUserId();
  if (!uid) return null;

  const { data: conv } = await supabase
    .from('dm_conversations')
    .select(`
      id, user_a, user_b, is_group, title, avatar_color, last_message_at, last_message_text, last_message_kind,
      pinned_message_id,
      pinned_msg:pinned_message_id (id, text, kind, deleted_at)
    `)
    .eq('id', conversationId)
    .single();
  if (!conv) return null;

  const isGroup = !!conv.is_group;
  if (isGroup) {
    const [{ count }, prefsRes] = await Promise.all([
      supabase
        .from('dm_conversation_members')
        .select('*', { count: 'exact', head: true })
        .eq('conversation_id', conversationId),
      supabase.from('dm_prefs').select('muted, archived').eq('conversation_id', conversationId).eq('user_id', uid).maybeSingle(),
    ]);
    const pm = (conv as Record<string, unknown>).pinned_msg as Record<string, unknown> | null;
    return {
      id: conv.id as string,
      otherUserId: null,
      otherUsername: 'group',
      otherDisplayName: (conv.title as string | null) ?? 'Group chat',
      otherAvatarColor: (conv.avatar_color as string | null) ?? '#C65F3F',
      otherAvatarUrl: null,
      otherLastSeenAt: null,
      isGroup: true,
      groupTitle: (conv.title as string | null) ?? 'Group chat',
      groupAvatarColor: (conv.avatar_color as string | null) ?? '#C65F3F',
      memberCount: count ?? 1,
      lastMessage: dmPreviewText(conv.last_message_kind as string | null, conv.last_message_text as string | null),
      lastMessageAt: (conv.last_message_at as string | null) ?? null,
      lastMessageKind: (conv.last_message_kind as string | null) ?? 'text',
      unreadCount: 0,
      pinnedMessage: pm && !pm.deleted_at
        ? { id: pm.id as string, content: (pm.text as string | null) ?? null, kind: (pm.kind as string) ?? 'text' }
        : null,
      muted: !!prefsRes.data?.muted,
      archived: !!prefsRes.data?.archived,
    };
  }

  const otherId: string = (conv.user_a as string) === uid ? (conv.user_b as string) : (conv.user_a as string);
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_color, avatar_url')
    .eq('id', otherId)
    .single();
  // A failure here is invisible in the UI — the fallbacks below just render
  // "User / @unknown" in the chat header. A failing select (a missing column grant
  // fails the whole thing with 42501) went unnoticed once, so report it.
  if (profileError) {
    captureException(profileError, {
      tags: { module: 'supabaseEchoApi', fn: 'fetchConversationById', op: 'profile' },
    });
  }

  const pm = (conv as Record<string, unknown>).pinned_msg as Record<string, unknown> | null;

  return {
    id: conv.id as string,
    otherUserId: otherId,
    otherUsername: (profile?.username as string | null) ?? 'unknown',
    otherDisplayName: (profile?.display_name as string | null) ?? (profile?.username as string | null) ?? 'User',
    otherAvatarColor: (profile?.avatar_color as string | null) ?? '#C65F3F',
    otherAvatarUrl: (profile?.avatar_url as string | null) ?? null,
    otherLastSeenAt: null, // presence now comes from get_presence; the field stays until the cleanup migration
    isGroup: false,
    groupTitle: null,
    groupAvatarColor: null,
    memberCount: 2,
    lastMessage: dmPreviewText(conv.last_message_kind as string | null, conv.last_message_text as string | null),
    lastMessageAt: (conv.last_message_at as string | null) ?? null,
    lastMessageKind: (conv.last_message_kind as string | null) ?? 'text',
    unreadCount: 0,
    pinnedMessage: pm && !pm.deleted_at
      ? { id: pm.id as string, content: (pm.text as string | null) ?? null, kind: (pm.kind as string) ?? 'text' }
      : null,
    muted: false,
    archived: false,
  };
}

/** Mark all unread incoming messages in a conversation as read. */
export async function markMessagesRead(conversationId: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { error } = await supabase.rpc('mark_messages_read', { p_conversation_id: conversationId });
  
  if (error) captureException(error, { tags: { fn: 'markMessagesRead' } });
}

/**
 * The time I last opened this conversation, kept privately on the server. Null when there is none yet, or
 * when the server does not have the function (before the read-receipts migration): callers then fall back
 * to receipts alone, which is how the app behaved before.
 */
export async function fetchMyReadMarker(conversationId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('get_my_read_marker', { p_conversation_id: conversationId });
  if (error) return null;
  return (data as string | null) ?? null;
}

/** Heartbeat. Tells the server this person is active now; the server decides whether to store it. */
export async function pingPresence(): Promise<void> {
  const { error } = await supabase.rpc('ping_presence');
  if (error) throw error;
}

/**
 * Presence for up to 50 people. The server answers for mutual follows only; everyone else comes back
 * offline and quiet, so the answer cannot be used to learn who follows or blocks whom.
 */
export async function fetchPresence(ids: string[]): Promise<PresenceRow[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase.rpc('get_presence', { p_user_ids: ids });
  if (error) throw error;
  return (data ?? []) as PresenceRow[];
}

/** Which versions of the Terms and the Privacy Policy the signed-in person has agreed to. */
export async function fetchMyLegalAcceptance(): Promise<{ kind: string; version: string }[]> {
  const { data, error } = await supabase.rpc('get_my_legal_acceptance');
  if (error) throw error;
  return (data ?? []) as { kind: string; version: string }[];
}

/** Record that the signed-in person agreed to these versions. Safe to repeat. */
export async function recordLegalAcceptance(terms: string, privacy: string): Promise<void> {
  const { error } = await supabase.rpc('record_legal_acceptance', { p_terms: terms, p_privacy: privacy });
  if (error) throw error;
}

/** Soft-delete a message (sender only). */
export async function deleteRemoteMessage(messageId: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('direct_messages')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', messageId)
    .eq('sender_id', uid);
  if (error) throw error;
}

/** Add a message reaction. */
export async function addMessageReaction(messageId: string, reactionValue: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('message_reactions')
    .upsert({ message_id: messageId, user_id: uid, emoji: reactionValue }, { onConflict: 'message_id,user_id,emoji', ignoreDuplicates: true });
  if (error) throw error;
}

/** Remove a message reaction. */
export async function removeMessageReaction(messageId: string, reactionValue: string): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase
    .from('message_reactions')
    .delete()
    .eq('message_id', messageId)
    .eq('user_id', uid)
    .eq('emoji', reactionValue);
  if (error) throw error;
}

/** Fetch messages for a conversation (oldest-first, paginated by cursor). */
const messageSelect = () => `
      id, conversation_id, sender_id, text, kind, ${SEALED_COLUMNS},
      created_at, read_at, deleted_at, edited_at,
      shared_echo_id, media_url,
      reply_to_id,
      reply_msg:reply_to_id (id, conversation_id, sender_id, created_at, text, kind, deleted_at, ${SEALED_COLUMNS}),
      reactions:message_reactions(id, user_id, emoji)
    `;

/** Rows from messageSelect() -> displayed messages: decrypt, resolve media, shape reactions. Order is kept. */
async function mapMessageRows(pageRows: Record<string, unknown>[], uid: string | null): Promise<RemoteDirectMessage[]> {
  const sealedRows: SealedRow[] = [];
  for (const m of pageRows) {
    sealedRows.push(m as unknown as SealedRow);
    if (m.reply_msg) sealedRows.push(m.reply_msg as unknown as SealedRow);
  }
  const readable = uid ? await readDirectMessages(sealedRows, uid) : new Map();

  const messages = await Promise.all(pageRows.map(async m => {
    const rm = (m.reply_msg as Record<string, unknown> | null);
    const kind = (m.kind as RemoteDirectMessage['kind']) ?? 'text';
    const storedMediaUrl = (m.media_url as string | null) ?? null;
    return {
      id: m.id as string,
      conversationId: m.conversation_id as string,
      senderId: m.sender_id as string,
      content: readable.get(m.id as string)?.text ?? ((m.text as string | null) ?? null),
      kind,
      createdAt: m.created_at as string,
      readAt: (m.read_at as string | null) ?? null,
      deletedAt: (m.deleted_at as string | null) ?? null,
      editedAt: (m.edited_at as string | null) ?? null,
      sharedEchoId: (m.shared_echo_id as string | null) ?? null,
      mediaUrl: kind === 'image' || kind === 'voice'
        ? await signedDmMediaUrl(storedMediaUrl)
        : storedMediaUrl,
      replyToId: (m.reply_to_id as string | null) ?? null,
      replyToContent: rm ? (readable.get(rm.id as string)?.text ?? ((rm.text as string | null) ?? null)) : null,
      replyToSenderId: rm ? ((rm.sender_id as string | null) ?? null) : null,
      replyToKind: rm ? ((rm.kind as string | null) ?? null) : null,
      replyToDeleted: rm ? !!(rm.deleted_at) : false,
      reactions: ((m.reactions as Record<string, unknown>[] | null) ?? []).map(r => ({
        id: r.id as string,
        messageId: m.id as string,
        userId: r.user_id as string,
        value: r.emoji as string,
      })),
      encrypted: readable.get(m.id as string)?.encrypted ?? false,
      unreadable: readable.get(m.id as string)?.unreadable ?? null,
    };
  }));

  return messages;
}

export async function fetchRemoteMessages(
  conversationId: string,
  limit = 40,
  cursor?: string,
): Promise<RemoteDirectMessage[]> {
  let q = supabase
    .from('direct_messages')
    .select(messageSelect())
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (cursor) q = q.lt('created_at', cursor);

  const { data, error } = await q;
  if (error) throw error;

  const uid = await getSessionUserId();
  // Newest first from the server; the thread reads oldest to newest.
  return mapMessageRows([...((data ?? []) as unknown as Record<string, unknown>[])].reverse(), uid);
}

/**
 * Just the named messages of one thread, mapped exactly like a page. What a
 * realtime event needs: one round trip for the rows that changed, instead of a
 * refetch of every loaded page.
 */
export async function fetchRemoteMessagesByIds(conversationId: string, ids: string[]): Promise<RemoteDirectMessage[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('direct_messages')
    .select(messageSelect())
    .eq('conversation_id', conversationId)
    .in('id', ids);
  if (error) throw error;
  const uid = await getSessionUserId();
  return mapMessageRows((data ?? []) as unknown as Record<string, unknown>[], uid);
}

export interface ConversationMedia {
  images: { id: string; url: string; createdAt: string }[];
  links: { id: string; url: string; createdAt: string }[];
}

/** Shared photos + links in a conversation, newest first (for Chat Details). */
export async function fetchConversationMedia(conversationId: string): Promise<ConversationMedia> {
  const { data, error } = await supabase
    .from('direct_messages')
    .select(`id, conversation_id, sender_id, text, kind, media_url, created_at, ${SEALED_COLUMNS}`)
    .eq('conversation_id', conversationId)
    .in('kind', ['image', 'link'])
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error || !data) return { images: [], links: [] };
  const uid = await getSessionUserId();
  const readable = uid ? await readDirectMessages(data as unknown as SealedRow[], uid) : new Map();

  const images: ConversationMedia['images'] = [];
  const links: ConversationMedia['links'] = [];
  for (const m of data as Record<string, unknown>[]) {
    const id = m.id as string;
    const createdAt = m.created_at as string;
    if (m.kind === 'image') {
      const url = await signedDmMediaUrl((m.media_url as string | null) ?? null);
      if (url) images.push({ id, url, createdAt });
    } else if (m.kind === 'link') {
      const raw = readable.get(id)?.text ?? (m.text as string | null) ?? '';
      const url = (raw.match(/https?:\/\/[^\s]+/i)?.[0]) ?? raw.trim();
      if (url) links.push({ id, url, createdAt });
    }
  }
  return { images, links };
}

// Suggested Users
export async function fetchSuggestedUsers(): Promise<import('../types').User[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];

  // Fetch users the current user is already following
  const { data: followingRows } = await supabase
    .from('follows')
    .select('following_id')
    .eq('follower_id', uid);
  const alreadyFollowing = new Set((followingRows ?? []).map((r: { following_id: string }) => r.following_id));
  alreadyFollowing.add(uid); // Exclude self

  // Fetch profiles not already followed, ordered by follower count desc
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_color, bio, follower_count')
    .not('id', 'in', `(${Array.from(alreadyFollowing).join(',')})`)
    // Internal accounts (the store reviewers') are never suggested.
    .eq('hidden_from_discovery', false)
    .order('follower_count', { ascending: false })
    .limit(8);

  if (error) throw error;

  return (data ?? []).map((p: any) => ({
    id: p.id,
    username: p.username ?? 'unknown',
    displayName: p.display_name ?? p.username ?? 'User',
    avatarColor: p.avatar_color ?? '#6366F1',
    bio: p.bio ?? '',
    followerCount: p.follower_count ?? 0,
    followingCount: 0,
    isVerified: false,
    echoCount: 0,
    createdAt: '',
  }));
}

// Thinking-partner matching
//
// Surfaces users by how their "thinking centroid" (avg echo embedding)
// compares to the viewer's — kindred minds ('similar') or productive friction
// ('different'). See migration 20260529010000_thinking_partners.sql.

export type ThinkingPartnerMode = 'similar' | 'different';

/** A matched user plus their cosine similarity to the viewer's centroid. */
export type ThinkingPartner = import('../types').User & { affinity: number };

interface ThinkingPartnerRow {
  id: string;
  username: string | null;
  display_name: string | null;
  bio: string | null;
  avatar_color: string | null;
  avatar_url: string | null;
  is_verified: boolean | null;
  follower_count: number | null;
  echo_count: number | null;
  affinity: number | null;
}

export async function fetchThinkingPartners(
  mode: ThinkingPartnerMode = 'similar',
  limit = 12,
): Promise<ThinkingPartner[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase.rpc('get_thinking_partners', {
    p_user_id: uid,
    p_limit: limit,
    p_mode: mode,
  });
  if (error) throw error;
  return ((data ?? []) as ThinkingPartnerRow[]).map(r => ({
    id: r.id,
    username: r.username ?? 'unknown',
    displayName: r.display_name ?? r.username ?? 'User',
    avatarColor: r.avatar_color ?? '#6366F1',
    avatarUrl: r.avatar_url ?? undefined,
    bio: r.bio ?? '',
    isVerified: r.is_verified ?? false,
    followerCount: r.follower_count ?? 0,
    followingCount: 0,
    echoCount: r.echo_count ?? 0,
    createdAt: '',
    affinity: r.affinity ?? 0,
  }));
}

// Thinking Fingerprint
/** An AI-synthesised portrait of how a user thinks, derived from their echoes. */
export interface ThinkingFingerprint {
  archetype: string;
  summary: string;
  themes: string[];
  reasoningStyle: string;
  signatureQuestion: string;
  /** 0–100 embedding spread: low = focused thinker, high = wide-ranging. */
  range: number;
  echoCount: number;
}

/**
 * Fetch (or generate) a user's Thinking Fingerprint via the edge function.
 * Returns null when the user doesn't yet have enough echoes (or synthesis is
 * unavailable) — callers should treat null as "not ready yet".
 */
export async function fetchThinkingFingerprint(
  userId: string,
  force = false,
): Promise<ThinkingFingerprint | null> {
  const { data, error } = await supabase.functions.invoke('thinking-fingerprint', {
    body: { user_id: userId, force },
  });
  if (error) return null;
  const r = data as {
    ready?: boolean;
    echo_count?: number;
    archetype?: string;
    summary?: string;
    themes?: string[];
    reasoning_style?: string;
    signature_question?: string;
    range?: number;
  } | null;
  if (!r || r.ready !== true) return null;
  return {
    archetype: r.archetype ?? 'Original thinker',
    summary: r.summary ?? '',
    themes: Array.isArray(r.themes) ? r.themes : [],
    reasoningStyle: r.reasoning_style ?? '',
    signatureQuestion: r.signature_question ?? '',
    range: typeof r.range === 'number' ? r.range : 0,
    echoCount: r.echo_count ?? 0,
  };
}

// Block / Mute
export async function fetchRemoteBlocks(): Promise<string[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('user_blocks')
    .select('blocked_id')
    .eq('blocker_id', uid);
  if (error) throw error;
  return (data ?? []).map((r: { blocked_id: string }) => r.blocked_id);
}

export async function fetchRemoteMutes(): Promise<string[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('user_mutes')
    .select('muted_id')
    .eq('muter_id', uid);
  if (error) throw error;
  return (data ?? []).map((r: { muted_id: string }) => r.muted_id);
}

export async function setRemoteBlock(targetUserId: string, block: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (block) {
    const { error } = await supabase
      .from('user_blocks')
      .upsert({ blocker_id: uid, blocked_id: targetUserId }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true });
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('user_blocks')
      .delete()
      .eq('blocker_id', uid)
      .eq('blocked_id', targetUserId);
    if (error) throw error;
  }
}

/**
 * Delete the signed-in account and everything it owns.
 *
 * Goes through the `delete-account` edge function rather than calling the
 * `delete_account()` RPC directly. The RPC only reaches Postgres and Supabase
 * Storage; every uploaded file actually lives in Cloudflare R2, which the
 * function purges first. Calling the RPC on its own would delete the account
 * while silently orphaning the user's media.
 *
 * Deliberately does NOT fall back to the bare RPC on failure: a "successful"
 * deletion that leaves photos behind is the exact outcome this replaces.
 */
export async function deleteAccount(): Promise<void> {
  const { data, error } = await supabase.functions.invoke('delete-account', {
    body: {},
  });

  if (error) {
    // Surface the function's own message when it sent one — it explains
    // whether anything was deleted.
    const detail =
      (data as { error?: string } | null)?.error ??
      (error as { message?: string }).message ??
      'Account deletion failed.';
    throw new Error(detail);
  }
}

export async function deleteRemoteAIConversations(): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) return;
  const { error } = await supabase
    .from('ai_conversations')
    .delete()
    .eq('user_id', uid);
  if (error) throw error;
}

export async function setRemoteMute(targetUserId: string, mute: boolean): Promise<void> {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not signed in');
  if (mute) {
    const { error } = await supabase
      .from('user_mutes')
      .upsert({ muter_id: uid, muted_id: targetUserId }, { onConflict: 'muter_id,muted_id', ignoreDuplicates: true });
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('user_mutes')
      .delete()
      .eq('muter_id', uid)
      .eq('muted_id', targetUserId);
    if (error) throw error;
  }
}

export interface UserAura {
  user_id: string;
  name: string;
  color: string;
  avatar_url?: string | null;
  text_content?: string;
  music_title?: string;
  music_artist?: string;
  music_url?: string;
  voice_url?: string;
  created_at: string;
}

export async function fetchNetworkAuras(): Promise<UserAura[]> {
  const uid = await getSessionUserId();
  if (!uid) return [];

  const { data: auras, error } = await supabase
    .from('user_auras')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  
  if (!auras || auras.length === 0) return [];

  const map = new Map<string, any>();
  for (const row of auras) {
    if (!map.has(row.user_id)) {
      map.set(row.user_id, row);
    }
  }
  const uniqueAuras = Array.from(map.values());
  const userIds = uniqueAuras.map(a => a.user_id);

  const { data: profiles, error: pErr } = await supabase
    .from('profiles')
    .select('id, display_name, avatar_color, avatar_url')
    .in('id', userIds);
  if (pErr) throw pErr;

  const profileMap = new Map(profiles?.map(p => [p.id, p]) || []);

  return uniqueAuras.map(row => {
    const p = profileMap.get(row.user_id);
    return {
      user_id: row.user_id,
      name: p?.display_name || 'Unknown',
      color: p?.avatar_color || '#999',
      avatar_url: (p?.avatar_url as string | null | undefined) ?? null,
      text_content: row.text_content,
      music_title: row.music_title,
      music_artist: row.music_artist,
      music_url: row.music_url,
      voice_url: row.voice_url,
      created_at: row.created_at,
    };
  });
}

export async function publishAura(aura: { text_content?: string, music_title?: string, music_artist?: string, music_url?: string, voice_url?: string, expires_in_hours?: number }) {
  const uid = await getSessionUserId();
  if (!uid) throw new Error('Not logged in');
  
  await supabase.from('user_auras').delete().eq('user_id', uid);
  
  const expiresAt = new Date(Date.now() + (aura.expires_in_hours || 24) * 60 * 60 * 1000).toISOString();
  
  const { error } = await supabase.from('user_auras').insert({
    user_id: uid,
    text_content: aura.text_content || null,
    // Same rules as a post's song: kept only with a title, link only as a Spotify track link.
    ...musicColumnsForUpdate({ musicTitle: aura.music_title, musicArtist: aura.music_artist, musicUrl: aura.music_url }),
    voice_url: aura.voice_url || null,
    expires_at: expiresAt,
  });
  if (error) throw error;
}
