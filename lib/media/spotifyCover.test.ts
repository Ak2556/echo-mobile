import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSpotifyOEmbed } from './spotifyCover';

const ok = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response);

afterEach(() => { vi.unstubAllGlobals(); });

describe('fetchSpotifyOEmbed', () => {
  it('reads the title and cover for a track id from the oEmbed endpoint', async () => {
    const fetchMock = vi.fn(() => ok({ title: ' Kesariya ', thumbnail_url: 'https://image-cdn.spotifycdn.com/x' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchSpotifyOEmbed('1a1a1a1a1a1a1a1a1a1a1a')).resolves.toEqual({ title: 'Kesariya', cover: 'https://image-cdn.spotifycdn.com/x' });
    expect(fetchMock).toHaveBeenCalledWith('https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F1a1a1a1a1a1a1a1a1a1a1a');
  });

  it('asks once per track', async () => {
    const fetchMock = vi.fn(() => ok({ title: 'Song', thumbnail_url: 'https://c/x' }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchSpotifyOEmbed('2b2b2b2b2b2b2b2b2b2b2b');
    await fetchSpotifyOEmbed('2b2b2b2b2b2b2b2b2b2b2b');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('drops a cover that is not https', async () => {
    vi.stubGlobal('fetch', vi.fn(() => ok({ title: 'Song', thumbnail_url: 'http://c/x' })));
    await expect(fetchSpotifyOEmbed('3c3c3c3c3c3c3c3c3c3c3c')).resolves.toEqual({ title: 'Song', cover: null });
  });

  it('answers null for a track Spotify does not know', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve({}) } as Response)));
    await expect(fetchSpotifyOEmbed('4d4d4d4d4d4d4d4d4d4d4d')).resolves.toBeNull();
  });

  it('asks again after a network failure instead of remembering it', async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => Promise.reject(new Error('offline')))
      .mockImplementationOnce(() => ok({ title: 'Song', thumbnail_url: 'https://c/x' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchSpotifyOEmbed('5e5e5e5e5e5e5e5e5e5e5e')).resolves.toBeNull();
    await expect(fetchSpotifyOEmbed('5e5e5e5e5e5e5e5e5e5e5e')).resolves.toEqual({ title: 'Song', cover: 'https://c/x' });
  });

  it('never calls out for something that is not a track id', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchSpotifyOEmbed('../evil')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
