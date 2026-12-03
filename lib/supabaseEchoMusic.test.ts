import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The song on a post has to survive the trip through Supabase. Until this was
 * fixed the composer sent music fields that insertRemoteEcho never wrote and the
 * feed never read, so the song was visible only on the author's optimistic card.
 */
const m = vi.hoisted(() => {
  type Call = { table: string; method: string; args: unknown[] };
  const calls: Call[] = [];
  const results: Record<string, { data: unknown; error: unknown }> = {};
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const method of ['select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq', 'gt', 'in', 'not', 'is', 'or', 'order', 'limit', 'single', 'maybeSingle']) {
      q[method] = (...args: unknown[]) => { calls.push({ table, method, args }); return q; };
    }
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve, reject);
    return q;
  };
  return { calls, results, chain };
});

vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: 'u1' } } }, error: null })) },
    from: vi.fn((table: string) => m.chain(table)),
    rpc: vi.fn((name: string, args: unknown) => {
      m.calls.push({ table: `rpc:${name}`, method: 'rpc', args: [args] });
      return Promise.resolve(m.results[`rpc:${name}`] ?? { data: [], error: null });
    }),
  },
}));

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  readAsStringAsync: vi.fn(),
  uploadAsync: vi.fn(),
}));

import { fetchRankedFeed, insertRemoteEcho } from './supabaseEchoApi';

const ID = '4cOdK2wGLETKBW3PvgPWqT';
const LINK = `https://open.spotify.com/track/${ID}`;

beforeEach(() => {
  m.calls.length = 0;
  for (const k of Object.keys(m.results)) delete m.results[k];
});

describe('insertRemoteEcho and the song', () => {
  it('writes the music columns, with the link rebuilt as a Spotify track link', async () => {
    m.results.public_echoes = { data: { id: 'e1' }, error: null };
    await insertRemoteEcho({
      id: 'e1', authorId: 'u1', prompt: 'Sunset', response: '', postType: 'photo', mediaUrls: ['https://x/1.jpg'],
      musicTitle: 'Kesariya', musicArtist: 'Arijit Singh', musicUrl: `${LINK}?si=share`,
    });
    const insert = m.calls.find(c => c.table === 'public_echoes' && c.method === 'insert');
    expect(insert?.args[0]).toMatchObject({ music_title: 'Kesariya', music_artist: 'Arijit Singh', music_url: LINK });
  });

  it('writes no music columns for a post without a song', async () => {
    m.results.public_echoes = { data: { id: 'e2' }, error: null };
    await insertRemoteEcho({ id: 'e2', authorId: 'u1', prompt: 'Hello', response: 'World' });
    const insert = m.calls.find(c => c.table === 'public_echoes' && c.method === 'insert');
    expect(insert?.args[0]).not.toHaveProperty('music_title');
    expect(insert?.args[0]).not.toHaveProperty('music_url');
  });
});

describe('fetchRankedFeed and the song', () => {
  const rankedRow = (id: string) => ({
    id, author_id: 'a1', title: 't', prompt: 'p', response: '', likes_count: 0, comment_count: 0,
    repost_count: 0, view_count: 0, created_at: '2026-12-03T00:00:00Z', media_urls: null, quoted_echo_id: null,
    username: 'asha', display_name: 'Asha', bio: '', avatar_color: '#000', avatar_url: null, is_verified: false,
    follower_count: 0, rank_score: 1,
  });

  it('adds the song from a follow-up read, since the RPC does not return the music columns', async () => {
    m.results['rpc:get_ranked_feed'] = { data: [rankedRow('e1'), rankedRow('e2')], error: null };
    m.results.public_echoes = { data: [{ id: 'e1', music_title: 'Kesariya', music_artist: 'Arijit Singh', music_url: LINK }], error: null };

    const items = await fetchRankedFeed({ limit: 2 });

    const musicRead = m.calls.find(c => c.table === 'public_echoes' && c.method === 'select');
    expect(musicRead?.args[0]).toBe('id, music_title, music_artist, music_url');
    expect(items.find(i => i.id === 'e1')).toMatchObject({ musicTitle: 'Kesariya', musicArtist: 'Arijit Singh', musicUrl: LINK });
    expect(items.find(i => i.id === 'e2')?.musicTitle).toBeUndefined();
  });

  it('still returns the page when the song read fails', async () => {
    m.results['rpc:get_ranked_feed'] = { data: [rankedRow('e1')], error: null };
    m.results.public_echoes = { data: null, error: { message: 'boom' } };
    const items = await fetchRankedFeed({ limit: 1 });
    expect(items).toHaveLength(1);
    expect(items[0].musicTitle).toBeUndefined();
  });
});
