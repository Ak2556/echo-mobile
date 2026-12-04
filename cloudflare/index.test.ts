import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from './index';
import { EDGE_TTL_SECONDS } from './mediaPolicy';

/**
 * Route-level checks for the media worker's access rules, run with in-memory
 * R2 buckets, a fake edge cache and a stubbed Supabase. Nothing here talks to
 * Cloudflare.
 */

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CONV = '33333333-3333-4333-8333-333333333333';
const SUPABASE_URL = 'https://proj.supabase.co';

type Stored = { body: string; type: string };

function bucket(objects: Record<string, Stored> = {}) {
  const toObject = (key: string) => {
    const o = objects[key];
    if (!o) return null;
    return {
      body: o.body,
      size: o.body.length,
      httpEtag: `"${key}"`,
      writeHttpMetadata: (h: Headers) => h.set('Content-Type', o.type),
    };
  };
  return {
    get: vi.fn(async (key: string) => toObject(key)),
    head: vi.fn(async (key: string) => toObject(key)),
    delete: vi.fn(async () => undefined),
    list: vi.fn(async () => ({ objects: [], truncated: false })),
  };
}

let echoMedia: ReturnType<typeof bucket>;
let dmMedia: ReturnType<typeof bucket>;
let miniAppMedia: ReturnType<typeof bucket>;
let avatars: ReturnType<typeof bucket>;
let cachePut: ReturnType<typeof vi.fn>;
let dailyQuestionRows: { question: string }[];
let cached: Response | undefined;
let memberOf: string[];
let fetchCalls: string[];

function env() {
  return {
    SUPABASE_URL,
    SUPABASE_ANON_KEY: 'anon-key',
    PURGE_SECRET: 'purge',
    AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE',
    AWS_SECRET_ACCESS_KEY: 'secret',
    R2_ACCOUNT_ID: 'acct',
    AVATARS_BUCKET: avatars,
    ECHO_MEDIA_BUCKET: echoMedia,
    DM_MEDIA_BUCKET: dmMedia,
    MINI_APP_MEDIA_BUCKET: miniAppMedia,
    MARKETPLACE_PHOTOS_BUCKET: bucket(),
    LEARN_LECTURES_BUCKET: bucket(),
  };
}

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} };

function call(path: string, init: RequestInit = {}) {
  return app.request(path, init, env(), ctx as never);
}

const authed = (init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { Authorization: 'Bearer user-token', ...((init.headers as Record<string, string>) ?? {}) },
});

beforeEach(() => {
  echoMedia = bucket({
    [`${ME}/a.jpg`]: { body: 'jpeg-bytes', type: 'image/jpeg' },
    [`${ME}/page.jpg`]: { body: '<script>alert(1)</script>', type: 'text/html' },
    'downloads/echo-latest.apk': { body: 'apk-bytes', type: 'application/vnd.android.package-archive' },
  });
  dmMedia = bucket({
    [`${OTHER}/${CONV}/1.jpg`]: { body: 'dm-bytes', type: 'image/jpeg' },
    [`${OTHER}/legacy.jpg`]: { body: 'old-dm-bytes', type: 'image/jpeg' },
  });
  miniAppMedia = bucket({ [`${ME}/voice-memo/1-abc.m4a`]: { body: 'memo', type: 'audio/mp4' } });
  avatars = bucket({ [`${ME}/avatar.jpg`]: { body: 'avatar-bytes', type: 'image/jpeg' } });
  cached = undefined;
  dailyQuestionRows = [{ question: 'What did you almost say today?' }];
  memberOf = [];
  fetchCalls = [];

  cachePut = vi.fn(async () => undefined);
  vi.stubGlobal('caches', {
    default: {
      match: vi.fn(async () => cached),
      put: cachePut,
    },
  });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    fetchCalls.push(url);
    if (url === `${SUPABASE_URL}/auth/v1/user`) return Response.json({ id: ME });
    const conv = /dm_conversations\?id=eq\.([0-9a-f-]+)/.exec(url);
    if (conv) return Response.json(memberOf.includes(conv[1]) ? [{ id: conv[1] }] : []);
    if (url.includes('/rest/v1/dm_conversation_members')) {
      return Response.json(memberOf.length ? [{ conversation_id: memberOf[0] }] : []);
    }
    if (url.includes('/rest/v1/daily_questions')) {
      return Response.json(dailyQuestionRows);
    }
    if (url.includes('/rest/v1/dm_conversations?select=id')) return Response.json([]);
    return new Response('unexpected', { status: 500 });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/media', () => {
  it('serves real media inline, with nosniff', async () => {
    const res = await call(`/media/echo-media/${ME}/a.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('never serves an uploaded page as a page, whatever the key ends in', async () => {
    const res = await call(`/media/echo-media/${ME}/page.jpg`);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="download.bin"');
  });

  it('re-derives headers for an entry cached before the fix', async () => {
    cached = new Response('<html>', { headers: { 'Content-Type': 'text/html' } });
    const res = await call(`/media/echo-media/${ME}/old.jpg`);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(echoMedia.get).not.toHaveBeenCalled();
  });

  it('keeps the real APK installable', async () => {
    const res = await call('/media/echo-media/downloads/echo-latest.apk');
    expect(res.headers.get('Content-Type')).toBe('application/vnd.android.package-archive');
  });

  // Regression: avatars are keyed `<uid>/avatar.<ext>` (supabaseEchoApi.uploadAvatar),
  // a FIXED key overwritten on every upload — so the "keys embed an upload
  // timestamp and are never rewritten" assumption behind the immutable year
  // does not hold for them. Served immutable, a new profile picture never
  // reaches anyone who already loaded the old one.
  it('does not serve an avatar immutable — the key is reused on every upload', async () => {
    const res = await call(`/media/avatars/${ME}/avatar.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60, must-revalidate');
  });

  it('still edge-caches avatars, so a feed of them costs no extra R2 reads', async () => {
    await call(`/media/avatars/${ME}/avatar.jpg`);
    expect(cachePut).toHaveBeenCalled();
  });

  it('keeps the immutable year for timestamped post media', async () => {
    const res = await call(`/media/echo-media/${ME}/a.jpg`);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });

  // Deleting an account purges R2 but cannot reach the edge: the Cache API is per
  // data centre and workers.dev has no zone to purge. So the lifetime of the edge's
  // own copy is what bounds how long a deleted person's photo stays readable at its
  // old URL. It was the client's year; a live test against production found it
  // still served (cf-cache-status: HIT) after the account was gone.
  describe('the edge copy is withdrawn within minutes, whatever clients are told', () => {
    const storedByEdge = () => cachePut.mock.calls[0][1] as Response;
    const aYearOld = () => new Response('old-bytes', {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' },
    });

    it('stores post media for minutes, not the client year', async () => {
      await call(`/media/echo-media/${ME}/a.jpg`);
      expect(cachePut).toHaveBeenCalledTimes(1);
      expect(storedByEdge().headers.get('Cache-Control')).toBe(`public, max-age=${EDGE_TTL_SECONDS}`);
    });

    it('the window is five minutes at most', () => {
      expect(EDGE_TTL_SECONDS).toBeLessThanOrEqual(300);
    });

    it('still tells the client the immutable year, so a phone never re-fetches', async () => {
      const res = await call(`/media/echo-media/${ME}/a.jpg`);
      expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    });

    it('stores the same bytes it served', async () => {
      const res = await call(`/media/echo-media/${ME}/a.jpg`);
      expect(await res.text()).toBe('jpeg-bytes');
      expect(await storedByEdge().text()).toBe('jpeg-bytes');
    });

    it('keeps an avatar at its own minute', async () => {
      await call(`/media/avatars/${ME}/avatar.jpg`);
      expect(storedByEdge().headers.get('Cache-Control')).toBe('public, max-age=60, must-revalidate');
    });

    it('serves a stored short-lived copy with the client contract, without reading R2', async () => {
      cached = new Response('jpeg-bytes', {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': `public, max-age=${EDGE_TTL_SECONDS}` },
      });
      const res = await call(`/media/echo-media/${ME}/a.jpg`);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
      expect(echoMedia.get).not.toHaveBeenCalled();
    });

    it('does not serve a year-long copy stored before this change when the object is gone', async () => {
      cached = aYearOld();
      const res = await call(`/media/echo-media/${ME}/deleted.jpg`);
      expect(res.status).toBe(404);
      expect(echoMedia.get).toHaveBeenCalled();
    });

    it('replaces a year-long copy of an object that still exists with a short one', async () => {
      cached = aYearOld();
      const res = await call(`/media/echo-media/${ME}/a.jpg`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('jpeg-bytes');
      expect(storedByEdge().headers.get('Cache-Control')).toBe(`public, max-age=${EDGE_TTL_SECONDS}`);
    });

    it('never stores a ranged response under the plain key', async () => {
      // Real R2 answers a ranged get with the slice and its range; the shared fake ignores Range.
      echoMedia.get.mockImplementationOnce((async () => ({
        body: 'jpeg',
        size: 10,
        httpEtag: '"a"',
        range: { offset: 0, length: 4 },
        writeHttpMetadata: (h: Headers) => h.set('Content-Type', 'image/jpeg'),
      })) as never);
      const res = await call(`/media/echo-media/${ME}/a.jpg`, { headers: { Range: 'bytes=0-3' } });
      expect(res.status).toBe(206);
      expect(cachePut).not.toHaveBeenCalled();
    });
  });

  it('still never edge-caches a withdrawable build', async () => {
    const res = await call('/media/echo-media/downloads/echo-latest.apk');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300, must-revalidate');
    expect(cachePut).not.toHaveBeenCalled();
  });

  it('no longer serves private mini-app media publicly', async () => {
    const res = await call(`/media/mini-app-media/${ME}/voice-memo/1-abc.m4a`);
    expect(res.status).toBe(404);
    expect(miniAppMedia.get).not.toHaveBeenCalled();
  });
});

describe('/upload-url', () => {
  it('signs a short-lived URL for an ordinary upload', async () => {
    const res = await call(`/upload-url?bucket=echo-media&path=${ME}/1_0.jpg`, authed());
    expect(res.status).toBe(200);
    const { signedUrl } = (await res.json()) as { signedUrl: string };
    expect(new URL(signedUrl).searchParams.get('X-Amz-Expires')).toBe('900');
  });

  it.each(['evil.html', 'echo-latest.apk', 'logo.svg'])('refuses %s', async name => {
    const res = await call(`/upload-url?bucket=echo-media&path=${ME}/${name}`, authed());
    expect(res.status).toBe(400);
  });

  it("still refuses another user's directory", async () => {
    const res = await call(`/upload-url?bucket=echo-media&path=${OTHER}/a.jpg`, authed());
    expect(res.status).toBe(403);
  });
});

describe('/mini-app-media-urls', () => {
  const post = (body: unknown) =>
    call('/mini-app-media-urls', authed({
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }));

  it("signs only the caller's own keys", async () => {
    const own = `${ME}/voice-memo/1-abc.m4a`;
    const res = await post({ paths: [own, `${OTHER}/voice-memo/2.m4a`, `${ME}/../${OTHER}/x.m4a`] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { urls: Record<string, string>; expiresIn: number };
    expect(Object.keys(body.urls)).toEqual([own]);
    const signed = new URL(body.urls[own]);
    expect(signed.pathname).toBe(`/mini-app-media/${own}`);
    expect(signed.searchParams.get('X-Amz-Expires')).toBe('3600');
    expect(signed.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });

  it('caps the lifetime at six hours', async () => {
    const res = await post({ paths: [`${ME}/a.m4a`], expiresIn: 999999 });
    expect(((await res.json()) as { expiresIn: number }).expiresIn).toBe(21600);
  });

  it.each([
    ['an empty list', []],
    ['more than 100 paths', Array.from({ length: 101 }, (_, i) => `${ME}/${i}.m4a`)],
    ['something that is not a list', 'not-a-list'],
  ])('rejects %s', async (_label, paths) => {
    expect((await post({ paths })).status).toBe(400);
  });

  it('requires a signed-in caller', async () => {
    const res = await call('/mini-app-media-urls', { method: 'POST', body: '{"paths":[]}' });
    expect(res.status).toBe(401);
  });
});

describe('/dm-media', () => {
  it('refuses an owner segment that is not a UUID', async () => {
    const res = await call('/dm-media/not-a-uuid/x.jpg', authed());
    expect(res.status).toBe(400);
  });

  it('refuses someone who is not in the conversation the file belongs to', async () => {
    memberOf = ['44444444-4444-4444-8444-444444444444']; // shares a different thread with the sender
    const res = await call(`/dm-media/${OTHER}/${CONV}/1.jpg`, authed());
    expect(res.status).toBe(403);
    expect(dmMedia.get).not.toHaveBeenCalled();
    expect(fetchCalls.some(u => u.includes('dm_conversation_members'))).toBe(false);
  });

  it('serves a member of that conversation, privately and with nosniff', async () => {
    memberOf = [CONV];
    const res = await call(`/dm-media/${OTHER}/${CONV}/1.jpg`, authed());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=300');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('refuses a key that does not name its conversation, even between contacts', async () => {
    // Legacy two-segment keys used to be served to anyone sharing any thread
    // with the owner. No message references one now; they are not served.
    memberOf = [CONV];
    const res = await call(`/dm-media/${OTHER}/legacy.jpg`, authed());
    expect(res.status).toBe(403);
    expect(dmMedia.get).not.toHaveBeenCalled();
  });
});

describe('/purge-object', () => {
  const purge = (body: unknown, secret = 'purge') =>
    call('/purge-object', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Purge-Secret': secret },
      body: JSON.stringify(body),
    });

  it('deletes one dm-media object for the service caller', async () => {
    const res = await purge({ bucket: 'dm-media', key: `${OTHER}/${CONV}/1.jpg` });
    expect(res.status).toBe(200);
    expect(dmMedia.delete).toHaveBeenCalledWith(`${OTHER}/${CONV}/1.jpg`);
  });

  it('refuses a wrong secret, another bucket, a bare folder and traversal', async () => {
    expect((await purge({ bucket: 'dm-media', key: `${OTHER}/1.jpg` }, 'wrong')).status).toBe(403);
    expect((await purge({ bucket: 'echo-media', key: `${ME}/a.jpg` })).status).toBe(400);
    expect((await purge({ bucket: 'dm-media', key: `${OTHER}/` })).status).toBe(400);
    expect((await purge({ bucket: 'dm-media', key: `${OTHER}/../${ME}/a.jpg` })).status).toBe(400);
    expect((await purge({ bucket: 'dm-media', key: 'not-a-user/1.jpg' })).status).toBe(400);
    expect(dmMedia.delete).not.toHaveBeenCalled();
  });

  it('needs no user session (the caller is the job worker)', async () => {
    await purge({ bucket: 'dm-media', key: `${OTHER}/${CONV}/1.jpg` });
    expect(fetchCalls.some(u => u.includes('/auth/v1/user'))).toBe(false);
  });
});

/**
 * The landing page claims "one question a day, the same for everyone". Showing
 * the real one turns that from a claim into something a visitor can verify by
 * installing and seeing the same sentence.
 */
describe('/daily-question', () => {
  it('returns today\'s question without an account', async () => {
    const res = await call('/daily-question');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { question: string; date: string };
    expect(body.question).toBe('What did you almost say today?');
    expect(body.date).toBe(new Date().toISOString().slice(0, 10));
  });

  // ensure_daily_question() is granted to anon and INSERTS a row when one is
  // missing. A marketing page must never reach a writer: the bank is seeded a
  // year ahead, so a plain select is all this needs.
  it('reads, and never calls the self-healing writer', async () => {
    await call('/daily-question');
    expect(fetchCalls.some(u => u.includes('/rest/v1/daily_questions'))).toBe(true);
    expect(fetchCalls.some(u => u.includes('ensure_daily_question'))).toBe(false);
    expect(fetchCalls.some(u => u.includes('/rpc/'))).toBe(false);
  });

  // The clock is pinned: run against the real time, this test only failed in
  // the last minute of a UTC day (CI, 2026-11-28 23:59:41).
  describe('expires at UTC midnight so nobody is served yesterday', () => {
    const maxAgeAt = async (iso: string) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(iso));
      try {
        const res = await call('/daily-question');
        return Number(/max-age=(\d+)/.exec(res.headers.get('Cache-Control') ?? '')?.[1]);
      } finally {
        vi.useRealTimers();
      }
    };

    it('midday: caches until midnight', async () => {
      expect(await maxAgeAt('2026-11-28T12:00:00Z')).toBe(12 * 3600);
    });

    it('19 s before midnight: caches 19 s, not a 60 s floor', async () => {
      expect(await maxAgeAt('2026-11-28T23:59:41Z')).toBe(19);
    });

    it('the last instant of the day: still a positive max-age', async () => {
      expect(await maxAgeAt('2026-11-28T23:59:59.900Z')).toBe(1);
    });
  });

  // The page keeps its written copy when this is null, so a missing row must
  // never be an error the visitor can see.
  it('answers null rather than failing when no row exists', async () => {
    dailyQuestionRows = [];
    const res = await call('/daily-question');
    expect(res.status).toBe(200);
    expect((await res.json() as { question: string | null }).question).toBeNull();
  });

  it('is readable from the site on its own origin', async () => {
    const res = await call('/daily-question');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeTruthy();
  });
});
