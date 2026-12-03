import { describe, expect, it } from 'vitest';
import { songLine, spotifyTrackId, spotifyTrackUrl } from './spotifyLink';

const ID = '4cOdK2wGLETKBW3PvgPWqT';

describe('spotifyTrackId', () => {
  it('reads the id from a track link, with or without a locale or query', () => {
    expect(spotifyTrackId(`https://open.spotify.com/track/${ID}`)).toBe(ID);
    expect(spotifyTrackId(`https://open.spotify.com/track/${ID}?si=abc123`)).toBe(ID);
    expect(spotifyTrackId(`https://open.spotify.com/intl-de/track/${ID}`)).toBe(ID);
    expect(spotifyTrackId(`https://open.spotify.com/intl-pt-BR/track/${ID}/`)).toBe(ID);
    expect(spotifyTrackId(`  https://open.spotify.com/track/${ID}  `)).toBe(ID);
  });

  it('reads the id from a spotify: URI', () => {
    expect(spotifyTrackId(`spotify:track:${ID}`)).toBe(ID);
  });

  it('refuses anything that is not a Spotify track link', () => {
    // The old picker stored the 30-second preview MP3 when Spotify sent one.
    expect(spotifyTrackId('https://p.scdn.co/mp3-preview/abc')).toBeNull();
    expect(spotifyTrackId(`http://open.spotify.com/track/${ID}`)).toBeNull();
    expect(spotifyTrackId(`https://open.spotify.com.evil.example/track/${ID}`)).toBeNull();
    expect(spotifyTrackId(`https://evil.example/?u=https://open.spotify.com/track/${ID}`)).toBeNull();
    expect(spotifyTrackId(`https://open.spotify.com/album/${ID}`)).toBeNull();
    expect(spotifyTrackId('https://open.spotify.com/track/short')).toBeNull();
    expect(spotifyTrackId(`javascript:alert(1)//open.spotify.com/track/${ID}`)).toBeNull();
    expect(spotifyTrackId('')).toBeNull();
    expect(spotifyTrackId(undefined)).toBeNull();
    expect(spotifyTrackId(null)).toBeNull();
  });
});

describe('spotifyTrackUrl', () => {
  it('builds the canonical link for a valid id only', () => {
    expect(spotifyTrackUrl(ID)).toBe(`https://open.spotify.com/track/${ID}`);
    expect(spotifyTrackUrl('../../evil')).toBeNull();
    expect(spotifyTrackUrl('')).toBeNull();
  });
});

describe('songLine', () => {
  it('never shows a missing artist as "undefined"', () => {
    expect(songLine('Kesariya', 'Arijit Singh')).toBe('Kesariya · Arijit Singh');
    expect(songLine('Kesariya', undefined)).toBe('Kesariya');
    expect(songLine('Kesariya', '  ')).toBe('Kesariya');
    expect(songLine(undefined, 'Arijit Singh')).toBe('Arijit Singh');
  });
});
