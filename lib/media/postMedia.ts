import type { MediaItem } from '../../types';
import { isVideoUri } from './videoMedia';

/**
 * What a post's media is made of, and in what order.
 *
 * A post stores its media as one list of URLs (`media_urls`): photos, or one video,
 * or both. The server already tells the two apart by the URL (the moderation pass
 * splits that list into images and videos), so a post that mixes them needs no
 * schema of its own. This is the client's side of the same rule.
 */

/**
 * The media of a post in display order, but only when it mixes photos and video.
 * A post with just photos or just a video returns undefined: those keep their own
 * layouts (`mediaUris`, `videoUri`) and nothing about them changes.
 */
export function mixedMediaItems(urls: readonly string[] | null | undefined): MediaItem[] | undefined {
  if (!urls || urls.length < 2) return undefined;
  const items = urls.map<MediaItem>(uri => (isVideoUri(uri) ? { kind: 'video', uri } : { kind: 'photo', uri }));
  const hasVideo = items.some(i => i.kind === 'video');
  const hasPhoto = items.some(i => i.kind === 'photo');
  return hasVideo && hasPhoto ? items : undefined;
}

/**
 * The URLs to store for a post, photos first and the video last. Photos keep their
 * positions, so the per-photo descriptions (alt text, indexed by photo) still line
 * up with the photo they describe.
 */
export function orderedMediaUrls(photoUrls: readonly string[], videoUrl?: string | null): string[] {
  return videoUrl ? [...photoUrls, videoUrl] : [...photoUrls];
}

/** Which of a queued post's local files are photos and which is the video. */
export function splitMediaByKind(urls: readonly string[], kinds?: readonly ('photo' | 'video')[]): { photos: string[]; videos: string[] } {
  const photos: string[] = [];
  const videos: string[] = [];
  urls.forEach((uri, i) => {
    const kind = kinds?.[i] ?? (isVideoUri(uri) ? 'video' : 'photo');
    (kind === 'video' ? videos : photos).push(uri);
  });
  return { photos, videos };
}
