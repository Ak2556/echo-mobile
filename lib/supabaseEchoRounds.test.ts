import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * How many requests a feed read waits for in a row. Measured on a device on
 * 2026-12-03 the Latest feed took three rounds (the page, then the authors'
 * profiles, then the viewer's likes/bookmarks/reposts/reactions). The profiles and
 * the engagement reads need only the page's rows, so they must go out together,
 * and the engagement reads must be limited to the page's ids.
 *
 * Each fake query records when it is awaited ("start") and when it answers
 * ("end"), so a test can tell a request that waited for another from one that did not.
 */
const m = vi.hoisted(() => {
  type Call = { table: string; method: string; args: unknown[] };
  const calls: Call[] = [];
  const events: string[] = [];
  const results: Record<string, { data: unknown; error: unknown }> = {};
  const getSession = vi.fn();
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'gt', 'lt', 'in', 'not', 'is', 'or', 'order', 'limit', 'single', 'maybeSingle']) {
      q[method] = (...args: unknown[]) => { calls.push({ table, method, args }); return q; };
    }
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      events.push(`start:${table}`);
      return Promise.resolve(results[table] ?? { data: [], error: null })
        .then(v => { events.push(`end:${table}`); return v; })
        .then(resolve, reject);
    };
    return q;
  };
  return { calls, events, results, chain, getSession };
});

vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: m.getSession },
    from: vi.fn((table: string) => m.chain(table)),
    rpc: vi.fn(() => Promise.resolve({ data: [], error: null })),
  },
}));

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  readAsStringAsync: vi.fn(),
  uploadAsync: vi.fn(),
}));

import { fetchRemoteBookmarkedFeed, fetchRemoteEchoById, fetchRemoteFeed } from './supabaseEchoApi';

const echoRow = (id: string, authorId: string) => ({
  id, author_id: authorId, title: 't', prompt: `prompt ${id}`, response: 'r', likes_count: 0, comment_count: 0,
  repost_count: 0, view_count: 0, created_at: '2026-12-03T00:00:00Z', media_urls: null, quoted_echo_id: null,
});
const profileRow = (id: string, username: string) => ({
  id, username, display_name: username, bio: '', avatar_color: '#000', avatar_url: null, is_verified: false,
  created_at: '2026-01-01T00:00:00Z', follower_count: 0,
});

/** The tables whose requests were issued, in order, between the end of `after` and the first answer that follows. */
function startedTogetherAfter(after: string): string[] {
  const rest = m.events.slice(m.events.lastIndexOf(`end:${after}`) + 1);
  const firstEnd = rest.findIndex(e => e.startsWith('end:'));
  return rest.slice(0, firstEnd === -1 ? rest.length : firstEnd).filter(e => e.startsWith('start:')).map(e => e.slice(6)).sort();
}
const inFilter = (table: string) => m.calls.find(c => c.table === table && c.method === 'in' && c.args[0] === 'echo_id')?.args[1];

beforeEach(() => {
  m.calls.length = 0;
  m.events.length = 0;
  for (const k of Object.keys(m.results)) delete m.results[k];
  m.getSession.mockReset();
  m.getSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null });
});

describe('fetchRemoteFeed (the Latest feed)', () => {
  beforeEach(() => {
    m.results.public_echoes = { data: [echoRow('e1', 'a1'), echoRow('e2', 'a2')], error: null };
    m.results.profiles = { data: [profileRow('a1', 'asha'), profileRow('a2', 'ravi')], error: null };
    m.results.echo_likes = { data: [{ echo_id: 'e1' }], error: null };
    m.results.echo_bookmarks = { data: [{ echo_id: 'e2' }], error: null };
    m.results.echo_reposts = { data: [], error: null };
    m.results.echo_reactions = { data: [], error: null };
  });

  it('asks for the authors and the viewer state in one round after the page, not one after the other', async () => {
    await fetchRemoteFeed({ limit: 2 });
    expect(startedTogetherAfter('public_echoes')).toEqual(['echo_bookmarks', 'echo_likes', 'echo_reactions', 'echo_reposts', 'profiles']);
  });

  it('limits likes, bookmarks and reposts to the ids on the page', async () => {
    await fetchRemoteFeed({ limit: 2 });
    expect(inFilter('echo_likes')).toEqual(['e1', 'e2']);
    expect(inFilter('echo_bookmarks')).toEqual(['e1', 'e2']);
    expect(inFilter('echo_reposts')).toEqual(['e1', 'e2']);
    expect(inFilter('echo_reactions')).toEqual(['e1', 'e2']);
  });

  it('still maps the authors and the viewer state onto each item', async () => {
    const items = await fetchRemoteFeed({ limit: 2 });
    const e1 = items.find(i => i.id === 'e1')!;
    const e2 = items.find(i => i.id === 'e2')!;
    expect(e1.username).toBe('asha');
    expect(e2.username).toBe('ravi');
    expect(e1.isLiked).toBe(true);
    expect(e1.isBookmarked).toBe(false);
    expect(e2.isBookmarked).toBe(true);
  });

  it('reads no viewer state when signed out, and still fetches the authors', async () => {
    m.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const items = await fetchRemoteFeed({ limit: 2 });
    expect(m.calls.some(c => c.table === 'echo_likes')).toBe(false);
    expect(m.calls.some(c => c.table === 'profiles')).toBe(true);
    expect(items.every(i => !i.isLiked && !i.isBookmarked)).toBe(true);
  });

  it('tolerates a failed engagement read, as before', async () => {
    m.results.echo_likes = { data: null, error: { message: 'boom' } };
    const items = await fetchRemoteFeed({ limit: 2 });
    expect(items).toHaveLength(2);
    expect(items.find(i => i.id === 'e1')!.isLiked).toBe(false);
  });

  it('still fails the page when the authors cannot be read', async () => {
    m.results.profiles = { data: null, error: { message: 'denied' } };
    await expect(fetchRemoteFeed({ limit: 2 })).rejects.toMatchObject({ message: 'denied' });
  });

  it('returns nothing and asks for nothing more when the page is empty', async () => {
    m.results.public_echoes = { data: [], error: null };
    expect(await fetchRemoteFeed({ limit: 2 })).toEqual([]);
    expect(m.calls.some(c => c.table === 'profiles')).toBe(false);
  });
});

describe('fetchRemoteBookmarkedFeed', () => {
  beforeEach(() => {
    m.results.echo_bookmarks = { data: [{ echo_id: 'e1' }, { echo_id: 'e2' }], error: null };
    m.results.public_echoes = { data: [echoRow('e1', 'a1'), echoRow('e2', 'a1')], error: null };
    m.results.profiles = { data: [profileRow('a1', 'asha')], error: null };
    m.results.echo_likes = { data: [{ echo_id: 'e2' }], error: null };
    m.results.echo_reposts = { data: [], error: null };
  });

  it('asks for the authors, likes and reposts together once the echoes are back', async () => {
    await fetchRemoteBookmarkedFeed();
    expect(startedTogetherAfter('public_echoes')).toEqual(['echo_likes', 'echo_reposts', 'profiles']);
  });

  it('limits likes to the bookmarked echoes instead of every like the viewer made', async () => {
    await fetchRemoteBookmarkedFeed();
    expect(inFilter('echo_likes')).toEqual(['e1', 'e2']);
  });

  it('still marks every item bookmarked and applies likes and authors', async () => {
    const items = await fetchRemoteBookmarkedFeed();
    expect(items.every(i => i.isBookmarked)).toBe(true);
    expect(items.find(i => i.id === 'e2')!.isLiked).toBe(true);
    expect(items.find(i => i.id === 'e1')!.isLiked).toBe(false);
    expect(items[0].username).toBe('asha');
  });

  it('returns nothing without a session', async () => {
    m.getSession.mockResolvedValue({ data: { session: null }, error: null });
    expect(await fetchRemoteBookmarkedFeed()).toEqual([]);
  });
});

describe('fetchRemoteEchoById', () => {
  beforeEach(() => {
    m.results.public_echoes = { data: echoRow('e1', 'a1'), error: null };
    m.results.profiles = { data: profileRow('a1', 'asha'), error: null };
    m.results.echo_likes = { data: { echo_id: 'e1' }, error: null };
    m.results.echo_bookmarks = { data: null, error: null };
    m.results.echo_reposts = { data: null, error: null };
  });

  it('asks for the author and the viewer state in one round after the echo', async () => {
    await fetchRemoteEchoById('e1');
    expect(startedTogetherAfter('public_echoes')).toEqual(['echo_bookmarks', 'echo_likes', 'echo_reposts', 'profiles']);
  });

  it('still maps the author and the viewer state', async () => {
    const item = await fetchRemoteEchoById('e1');
    expect(item).toMatchObject({ id: 'e1', username: 'asha', isLiked: true, isBookmarked: false });
  });

  it('reads no viewer state when signed out', async () => {
    m.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const item = await fetchRemoteEchoById('e1');
    expect(m.calls.some(c => c.table === 'echo_likes')).toBe(false);
    expect(item).toMatchObject({ id: 'e1', username: 'asha', isLiked: false });
  });

  it('returns null for an echo that does not exist', async () => {
    m.results.public_echoes = { data: null, error: { code: 'PGRST116', message: 'none' } };
    expect(await fetchRemoteEchoById('missing')).toBeNull();
  });
});
