/**
 * Spotify track links for the song on a post.
 *
 * A post stores its song as title, artist and a link (music_url). Any client can
 * write any string into that column, so the stored value is never opened as it
 * is: the track id is parsed out and the link rebuilt on open.spotify.com.
 * Anything that does not parse as a Spotify track is treated as no link.
 *
 * Spotify does not allow its audio to be played over a post (Developer Policy
 * III.6), so the song is shown, not played: the sticker links out to Spotify.
 * Pure string work, no URL parsing: React Native's URL support is partial.
 */

/**
 * Spotify's green: with black and white, one of the three colours its logo may
 * be shown in (design guidelines). A brand colour, so it lives here rather than
 * in the theme.
 */
export const SPOTIFY_GREEN = '#1ED760';

const TRACK_ID = /^[0-9A-Za-z]{22}$/;
const TRACK_LINK = /^https:\/\/open\.spotify\.com\/(?:intl-[A-Za-z]{2}(?:-[A-Za-z]{2})?\/)?track\/([0-9A-Za-z]{22})(?:[/?#].*)?$/;
const TRACK_URI = /^spotify:track:([0-9A-Za-z]{22})$/;

/** The 22-character Spotify track id in a track link or URI, or null. */
export function spotifyTrackId(link: string | null | undefined): string | null {
  if (!link) return null;
  const s = link.trim();
  return TRACK_LINK.exec(s)?.[1] ?? TRACK_URI.exec(s)?.[1] ?? null;
}

/** The canonical web link for a track id. It hands off to the Spotify app where installed. */
export function spotifyTrackUrl(id: string): string | null {
  return TRACK_ID.test(id) ? `https://open.spotify.com/track/${id}` : null;
}

/** "Title · Artist", leaving out whichever is missing, so a song never reads "· undefined". */
export function songLine(title?: string | null, artist?: string | null): string {
  return [title?.trim(), artist?.trim()].filter(Boolean).join(' · ');
}
