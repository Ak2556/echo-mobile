/**
 * What Spotify's public oEmbed endpoint says about a track: its title and cover.
 *
 * Used two ways. A post's cover art is fetched when the post is shown rather
 * than stored with it, since Spotify's terms do not allow keeping its content
 * indefinitely (Developer Terms IV.3.1). And a Spotify link pasted into the
 * music picker becomes a song without the search API, which needs a key Spotify
 * restricts (Development Mode); oEmbed is documented for exactly this, links "in
 * messaging and user-created posts". No key, and it allows any origin, so it
 * works on web too. It gives no artist.
 */
import { useEffect, useState } from 'react';
import { spotifyTrackUrl } from './spotifyLink';

export type SpotifyOEmbed = { title: string | null; cover: string | null };

const cache = new Map<string, Promise<SpotifyOEmbed | null>>();

/** Title and cover for a track id, or null when Spotify does not know it. Cached per id. */
export function fetchSpotifyOEmbed(trackId: string): Promise<SpotifyOEmbed | null> {
  const link = spotifyTrackUrl(trackId);
  if (!link) return Promise.resolve(null);
  let pending = cache.get(trackId);
  if (!pending) {
    pending = fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(link)}`)
      .then(res => (res.ok ? res.json() : null))
      .then((body: { title?: unknown; thumbnail_url?: unknown } | null) => {
        if (!body) return null;
        const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null;
        const cover = typeof body.thumbnail_url === 'string' && body.thumbnail_url.startsWith('https://') ? body.thumbnail_url : null;
        return { title, cover };
      })
      .catch(() => {
        // A network failure is not an answer: forget it so the next showing asks again.
        cache.delete(trackId);
        return null;
      });
    cache.set(trackId, pending);
  }
  return pending;
}

export function fetchSpotifyCover(trackId: string): Promise<string | null> {
  return fetchSpotifyOEmbed(trackId).then(info => info?.cover ?? null);
}

/** The cover for a track: `known` when the caller already has it (the composer's search result), else fetched. */
export function useSpotifyCover(trackId: string | null, known?: string): string | undefined {
  const [cover, setCover] = useState<string | undefined>(known);
  useEffect(() => {
    if (known) { setCover(known); return; }
    if (!trackId) { setCover(undefined); return; }
    let live = true;
    void fetchSpotifyCover(trackId).then(url => { if (live) setCover(url ?? undefined); });
    return () => { live = false; };
  }, [trackId, known]);
  return cover;
}
