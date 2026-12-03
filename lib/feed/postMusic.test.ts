import { describe, expect, it } from 'vitest';
import { musicColumns, musicColumnsForUpdate } from './postMusic';
import { mapEchoRowToFeedItem, type SupabaseEchoRow } from './mapSupabaseEcho';

const ID = '4cOdK2wGLETKBW3PvgPWqT';
const LINK = `https://open.spotify.com/track/${ID}`;

describe('musicColumns', () => {
  it('stores a picked song with its canonical track link', () => {
    expect(musicColumns({ musicTitle: ' Kesariya ', musicArtist: 'Arijit Singh', musicUrl: `${LINK}?si=x` })).toEqual({
      music_title: 'Kesariya', music_artist: 'Arijit Singh', music_url: LINK,
    });
  });

  it('keeps the song but drops a link that is not a Spotify track (a preview MP3)', () => {
    expect(musicColumns({ musicTitle: 'Kesariya', musicArtist: 'Arijit Singh', musicUrl: 'https://p.scdn.co/mp3-preview/abc' })).toEqual({
      music_title: 'Kesariya', music_artist: 'Arijit Singh', music_url: null,
    });
  });

  it('stores nothing without a title', () => {
    expect(musicColumns({ musicArtist: 'Arijit Singh', musicUrl: LINK })).toBeNull();
    expect(musicColumns({ musicTitle: '   ' })).toBeNull();
    expect(musicColumns(undefined)).toBeNull();
  });

  it('bounds the stored text', () => {
    const cols = musicColumns({ musicTitle: 'a'.repeat(500), musicArtist: 'b'.repeat(500) });
    expect(cols?.music_title).toHaveLength(200);
    expect(cols?.music_artist).toHaveLength(200);
  });
});

describe('musicColumnsForUpdate', () => {
  it('clears all three columns when the song was removed', () => {
    expect(musicColumnsForUpdate(null)).toEqual({ music_title: null, music_artist: null, music_url: null });
  });
});

describe('mapEchoRowToFeedItem and the song', () => {
  const row = (extra: Partial<SupabaseEchoRow>): SupabaseEchoRow => ({
    id: 'e1', author_id: 'u1', title: 't', prompt: 'p', response: 'r',
    likes_count: 0, comment_count: 0, repost_count: 0, view_count: 0, created_at: '2026-12-03T00:00:00Z',
    ...extra,
  });
  const map = (r: SupabaseEchoRow) => mapEchoRowToFeedItem(r, undefined, new Set(), new Set(), new Set());

  it('carries the song from the row to the card', () => {
    const item = map(row({ music_title: 'Kesariya', music_artist: 'Arijit Singh', music_url: LINK }));
    expect(item.musicTitle).toBe('Kesariya');
    expect(item.musicArtist).toBe('Arijit Singh');
    expect(item.musicUrl).toBe(LINK);
  });

  it('shows no song when the row has none, even with stray artist or link', () => {
    const item = map(row({ music_title: null, music_artist: 'X', music_url: LINK }));
    expect(item.musicTitle).toBeUndefined();
    expect(item.musicArtist).toBeUndefined();
    expect(item.musicUrl).toBeUndefined();
  });
});
