/**
 * The song on a post, between the composer's fields and the public_echoes
 * columns (music_title, music_artist, music_url).
 *
 * A title is what makes a song: without one nothing is stored. The link is kept
 * only as a canonical open.spotify.com track link (see spotifyLink.ts), so a
 * Spotify preview URL or anything else a client sends is dropped, not stored.
 */
import { spotifyTrackId, spotifyTrackUrl } from '../media/spotifyLink';

export type PostMusic = {
  musicTitle?: string;
  musicArtist?: string;
  musicUrl?: string;
};

export type PostMusicColumns = {
  music_title: string | null;
  music_artist: string | null;
  music_url: string | null;
};

const MAX_LEN = 200;

/** Columns for a post's song, or null when there is no song to store. */
export function musicColumns(music: PostMusic | null | undefined): PostMusicColumns | null {
  const title = music?.musicTitle?.trim().slice(0, MAX_LEN);
  if (!title) return null;
  const id = spotifyTrackId(music?.musicUrl);
  return {
    music_title: title,
    music_artist: music?.musicArtist?.trim().slice(0, MAX_LEN) || null,
    music_url: id ? spotifyTrackUrl(id) : null,
  };
}

/** For an edit: the song's columns, or all three cleared when the song was removed. */
export function musicColumnsForUpdate(music: PostMusic | null | undefined): PostMusicColumns {
  return musicColumns(music) ?? { music_title: null, music_artist: null, music_url: null };
}
