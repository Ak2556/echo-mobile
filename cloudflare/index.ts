import { timingSafeEqual } from './timingSafeEqual';
import { Hono } from 'hono';
import { AwsClient } from 'aws4fetch';
import { EDGE_TTL_SECONDS, UUID_PATTERN, dmConversationFromKey, isUnboundedEdgeCopy, mediaHeaders, presignTtl, uploadPathAllowed } from './mediaPolicy';
import { BUCKET_NAMES, OBJECT_SIZE_CAPS, sweepOversized, type BucketName } from './sizeCaps';

type Bindings = {
  /** Supabase project URL. Set via `wrangler secret put SUPABASE_URL`. */
  SUPABASE_URL: string;
  /** Supabase publishable (anon) key. Safe to expose, but not to hardcode. */
  SUPABASE_ANON_KEY: string;
  /**
   * Shared secret for POST /purge-user. Only the account-deletion edge function
   * knows it. `wrangler secret put PURGE_SECRET`.
   */
  PURGE_SECRET: string;

  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  R2_ACCOUNT_ID: string;

  AVATARS_BUCKET: R2Bucket;
  ECHO_MEDIA_BUCKET: R2Bucket;
  DM_MEDIA_BUCKET: R2Bucket;
  MINI_APP_MEDIA_BUCKET: R2Bucket;
  MARKETPLACE_PHOTOS_BUCKET: R2Bucket;
  LEARN_LECTURES_BUCKET: R2Bucket;

  /**
   * "true" makes the scheduled size sweep delete oversized uploads. Anything else
   * only logs what it would delete, which is how a new ceiling is first checked
   * against what is already stored. Set in wrangler.toml [vars].
   */
  SIZE_SWEEP_ENFORCE?: string;
};

type Vars = { user_id: string; access_token: string };

/** Six hours: longer than any lecture, shorter than a day. */
const LECTURE_URL_TTL_SECONDS = 6 * 60 * 60;

/**
 * An upload starts as soon as its URL arrives, and R2 checks expiry when the
 * request starts, not when it finishes. Fifteen minutes is plenty. aws4fetch's
 * default is a day.
 */
const UPLOAD_URL_TTL_SECONDS = 15 * 60;

const app = new Hono<{ Bindings: Bindings; Variables: Vars }>();

const ALLOWED_BUCKETS = BUCKET_NAMES;

function bucketBinding(env: Bindings, name: BucketName): R2Bucket {
  switch (name) {
    case 'avatars': return env.AVATARS_BUCKET;
    case 'echo-media': return env.ECHO_MEDIA_BUCKET;
    case 'dm-media': return env.DM_MEDIA_BUCKET;
    case 'mini-app-media': return env.MINI_APP_MEDIA_BUCKET;
    case 'marketplace-photos': return env.MARKETPLACE_PHOTOS_BUCKET;
    case 'learn-lectures': return env.LEARN_LECTURES_BUCKET;
  }
}

/**
 * Delete every object under `${userId}/` in one bucket.
 * R2 lists 1000 keys at a time, so this pages until the listing is exhausted.
 */
async function purgePrefix(bucket: R2Bucket, prefix: string): Promise<number> {
  let deleted = 0;
  let cursor: string | undefined;
  do {
    const listing = await bucket.list({ prefix, cursor, limit: 1000 });
    const keys = listing.objects.map(o => o.key);
    if (keys.length) {
      await bucket.delete(keys);
      deleted += keys.length;
    }
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);
  return deleted;
}

// ── service-to-service purge ────────────────────────────────────────────────
// Registered BEFORE the user-auth middleware: this caller is the account
// deletion edge function holding a shared secret, not a signed-in user.
app.post('/purge-user', async (c) => {
  const provided = c.req.header('X-Purge-Secret');
  const expected = c.env.PURGE_SECRET;

  if (!expected) return c.json({ error: 'Purge is not configured' }, 503);
  // Genuinely constant-time now. The previous comment claimed this and the
  // code did not do it: `provided !== expected` short-circuits on the first
  // differing byte.
  if (!provided || !(await timingSafeEqual(provided, expected))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const body = await c.req
    .json<{ user_id?: string }>()
    .catch(() => ({}) as { user_id?: string });
  const userId = body.user_id;
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) {
    return c.json({ error: 'A valid user_id is required' }, 400);
  }

  const prefix = `${userId}/`;
  const result: Record<string, number> = {};
  for (const name of ALLOWED_BUCKETS) {
    try {
      result[name] = await purgePrefix(bucketBinding(c.env, name), prefix);
    } catch (err) {
      // Report per-bucket rather than failing the whole purge — a partial
      // purge that reports honestly is better than an opaque 500.
      result[name] = -1;
    }
  }

  const failed = Object.values(result).some(n => n < 0);
  return c.json({ user_id: userId, deleted: result }, failed ? 207 : 200);
});

// ── service-to-service single-object delete ─────────────────────────────────
// The job worker deleting the media of a deleted DM. The database decides the
// key (it must lie in the message sender's own folder; see
// supabase/functions/_shared/dmMediaKey.ts); this only checks it is a
// well-formed key under a user folder, and only in dm-media. Deleting a key
// that is already gone succeeds, so a retried job is harmless.
app.post('/purge-object', async (c) => {
  const provided = c.req.header('X-Purge-Secret');
  const expected = c.env.PURGE_SECRET;
  if (!expected) return c.json({ error: 'Purge is not configured' }, 503);
  if (!provided || !(await timingSafeEqual(provided, expected))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const body = await c.req
    .json<{ bucket?: string; key?: string }>()
    .catch(() => ({}) as { bucket?: string; key?: string });
  if (body.bucket !== 'dm-media') return c.json({ error: 'Only dm-media objects can be purged here' }, 400);
  const key = body.key ?? '';
  const [owner, ...rest] = key.split('/');
  if (!UUID_PATTERN.test(owner ?? '') || rest.length === 0 || !rest.join('/') || key.includes('..')) {
    return c.json({ error: 'A key under a user folder is required' }, 400);
  }

  await c.env.DM_MEDIA_BUCKET.delete(key);
  return c.json({ deleted: key });
});

// ── public media read ───────────────────────────────────────────────────────
// Registered BEFORE the user-auth middleware, and deliberately so: feed images
// and avatars are rendered by <Image source={{ uri }} />, which has no way to
// attach an Authorization header. Before the R2 migration these lived on
// Supabase Storage under /object/public/..., so serving them unauthenticated
// restores the previous boundary rather than widening it.
//
// dm-media is deliberately absent. It stays behind /dm-media/:userId/:filename,
// which checks conversation membership. learn-lectures is absent for the same
// reason: who may watch a lecture is decided by RLS, and playback goes through
// a short-lived presigned URL minted by /learn-lecture-url.
//
// mini-app-media is absent too. It was a PRIVATE Supabase bucket (owner-read
// only), so serving it here widened access rather than restoring it. Voice
// memos and studio captures now go through /mini-app-media-urls, which signs
// short-lived URLs for the owner alone.
const PUBLIC_READ_BUCKETS = ['avatars', 'echo-media', 'marketplace-photos'] as const;

app.get('/media/:bucket/:key{.+}', async (c) => {
  const bucket = c.req.param('bucket');
  const key = c.req.param('key');

  if (!(PUBLIC_READ_BUCKETS as readonly string[]).includes(bucket)) {
    // Covers both unknown buckets and dm-media, which must not be readable here.
    return c.text('Not Found', 404);
  }
  if (key.includes('..')) return c.text('Bad Request', 400);

  // Distributable builds are revocable; feed media is not.
  //
  // Everything else under /media is content-addressed by an upload timestamp
  // and never rewritten, so caching it for a year is free correctness. A build
  // under downloads/ is different: deleting it from R2 is supposed to withdraw
  // it. With an immutable edge copy it does not — deleting the 24 August APK
  // left the edge serving it with cf-cache-status: HIT and age 17343, and it
  // would have kept doing so for a year. workers.dev has no zone, so there is
  // no purge API to reach for, and the Cache API only evicts the colo you
  // happen to hit.
  //
  // So downloads/ is read straight from R2 every time. It is a rare, large
  // request where an R2 read costs nothing next to the transfer, and it makes
  // deletion mean deletion in every colo at once.
  const revocable = key.startsWith('downloads/');

  // Avatars break the timestamp assumption above. uploadAvatar (see
  // lib/supabaseEchoApi.ts) writes `${uid}/avatar.${ext}` — a FIXED key,
  // overwritten in place every time someone changes their picture, so the URL
  // never changes and an immutable edge copy pins the OLD image for a year.
  // Exactly the downloads/ failure again, with a different cause: there the
  // object is deleted, here it is replaced.
  //
  // It is still worth edge-caching (a feed is mostly avatars, and making them
  // revocable would cost an R2 read per card), so this is a short TTL plus
  // must-revalidate rather than no caching at all: a new picture is live within
  // the minute, and revalidation after that is a cheap 304 against the etag.
  const mutable = bucket === 'avatars';

  // What CLIENTS are told, on a first read and on a cached one alike. Post media
  // is immutable for a year in the phone's own cache; builds and avatars
  // revalidate. This is deliberately not what the EDGE keeps a copy for: see
  // EDGE_TTL_SECONDS.
  const clientCacheControl = revocable || mutable
    ? `public, max-age=${revocable ? 300 : 60}, must-revalidate`
    : 'public, max-age=31536000, immutable';

  // Video needs byte ranges. Without them a player cannot fetch a header, start
  // on a partial buffer, or seek — it has to pull the whole file before the
  // first frame, so every scroll in the flow stalls for the length of a full
  // download. Measured on a real feed video: `Range: bytes=0-1023` returned
  // HTTP 200 and all 2,781,332 bytes.
  const rangeHeader = c.req.header('range');

  const cache = caches.default;
  const cacheKey = new Request(new URL(c.req.url).toString(), { method: 'GET' });

  // Range requests bypass the edge cache in both directions. Reading is
  // pointless (the cached entry is the whole object, and slicing it here would
  // cost more than the R2 read), and WRITING a partial body under the plain URL
  // key would poison the cache: every later full request would be served a
  // truncated file. The cache key carries no Range, so this separation is the
  // only thing keeping the two response shapes apart.
  if (!revocable && !rangeHeader) {
    // workers.dev applies no zone caching, so without this every view of the
    // same image costs a worker invocation and an R2 read. Responses carry
    // `immutable` already; this is what makes the edge honour it.
    const cached = await cache.match(cacheKey);
    // A copy stored with the client's year-long `immutable` is not served: the
    // edge would keep it that long, whether or not the object is still in R2
    // (see EDGE_TTL_SECONDS). It falls through to R2 and is replaced below.
    if (cached && !isUnboundedEdgeCopy(cached.headers)) {
      // Headers are re-derived on the way out, so an entry cached before
      // mediaHeaders existed can't still be served as a page. The stored copy
      // expires in minutes; what the client is told is unchanged.
      const hit = mediaHeaders(cached.headers, key);
      hit.set('Cache-Control', clientCacheControl);
      return new Response(cached.body, { status: cached.status, headers: hit });
    }
  }

  // Hand R2 the raw headers and let it parse the Range itself, so suffix ranges
  // ("bytes=-500") and open-ended ranges ("bytes=1000-") behave to spec without
  // this worker reimplementing RFC 7233.
  // R2 THROWS on an unsatisfiable range rather than returning null, so this has
  // to be caught: without the try/catch the exception escapes as a 500 and a
  // player probing past the end of a file gets a server error instead of the
  // 416 that tells it the real length. Verified against a preview deployment —
  // `Range: bytes=99999999-` returned 500 before this catch existed.
  let object: R2ObjectBody | null;
  try {
    object = rangeHeader
      ? await bucketBinding(c.env, bucket as BucketName).get(key, { range: c.req.raw.headers })
      : await bucketBinding(c.env, bucket as BucketName).get(key);
  } catch {
    const head = await bucketBinding(c.env, bucket as BucketName).head(key);
    if (!head) return c.text('Not Found', 404);
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${head.size}`, 'Accept-Ranges': 'bytes' },
    });
  }

  if (!object) return c.text('Not Found', 404);

  const stored = new Headers();
  object.writeHttpMetadata(stored); // content-type, as stored on upload
  const headers = mediaHeaders(stored, key);
  headers.set('etag', object.httpEtag);
  // Advertised on EVERY response, not just ranged ones. A player that asks for
  // the first bytes and sees no Accept-Ranges on the reply gives up on partial
  // fetches for the rest of the file.
  headers.set('Accept-Ranges', 'bytes');
  // Keys embed an upload timestamp and are never rewritten, so a hit is safe to
  // cache indefinitely — except for builds, which have to stay withdrawable.
  headers.set('Cache-Control', clientCacheControl);

  const resolved = 'range' in object ? object.range : undefined;
  if (rangeHeader && resolved) {
    // object.size is the size of the WHOLE object even on a ranged get, which
    // is what Content-Range's total has to report.
    const total = object.size;
    const offset = 'offset' in resolved && resolved.offset !== undefined
      ? resolved.offset
      : 'suffix' in resolved
        ? total - resolved.suffix
        : 0;
    const length = 'length' in resolved && resolved.length !== undefined
      ? resolved.length
      : total - offset;
    const end = offset + length - 1;

    headers.set('Content-Range', `bytes ${offset}-${end}/${total}`);
    headers.set('Content-Length', String(length));
    return new Response(object.body, { status: 206, headers });
  }

  const res = new Response(object.body, { headers });
  if (!revocable) {
    // Cache after responding — the user should not wait on the write. Only the
    // public buckets reach here; dm-media is served by its own gated route and
    // is deliberately never edge-cached. Only full responses reach this line.
    //
    // The stored copy gets its own, shorter lifetime (EDGE_TTL_SECONDS) rather
    // than the client's year, so deleting the object from R2 withdraws it from
    // the edge within minutes. Avatars already revalidate every minute and keep
    // that.
    const forEdge = new Headers(headers);
    forEdge.set('Cache-Control', mutable ? clientCacheControl : `public, max-age=${EDGE_TTL_SECONDS}`);
    const copy = res.clone();
    c.executionCtx.waitUntil(cache.put(cacheKey, new Response(copy.body, { headers: forEdge })));
  }
  return res;
});

// ── public booking page ─────────────────────────────────────────────────────
// Served before the auth middleware, because the whole point is that the person
// opening it has no Echo account. Only published profiles with a slug resolve;
// everything else is a 404, so this can never turn a private profile into a
// public one.
app.get('/book/:slug', async (c) => {
  const slug = (c.req.param('slug') ?? '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug)) return c.text('Not Found', 404);

  let tutor: { headline?: string; bio?: string; subjects?: string[]; hourly_rate?: string | null; currency?: string } | undefined;
  try {
    const res = await fetch(
      `${c.env.SUPABASE_URL}/rest/v1/learn_tutors?public_slug=eq.${slug}&is_published=eq.true` +
      `&select=headline,bio,subjects,hourly_rate,currency&limit=1`,
      { headers: { apikey: c.env.SUPABASE_ANON_KEY } },
    );
    if (res.ok) tutor = (await res.json<typeof tutor[]>())[0];
  } catch {
    return c.text('Temporarily unavailable', 503);
  }
  if (!tutor) return c.text('Not Found', 404);

  const esc = (v: unknown) =>
    String(v ?? '').replace(/[&<>"']/g, ch =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));

  const rate = tutor.hourly_rate
    ? `${esc(tutor.currency ?? 'INR')} ${esc(tutor.hourly_rate)} / hour`
    : '';

  const html = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Book a session &middot; EchoX</title>
<style>
  :root{color-scheme:dark;--bg:#0C0B09;--fg:#F5F2EC;--mut:#9B958A;--acc:#8FA65C;--sur:#17150F}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
  main{max-width:34rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
  h1{font-size:1.6rem;line-height:1.25;margin:0 0 .25rem}
  .mut{color:var(--mut)}
  .subjects{margin:.75rem 0 0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:.5rem}
  .subjects li{background:var(--sur);border-radius:999px;padding:.3rem .7rem;font-size:.82rem}
  form{margin-top:2rem;display:grid;gap:.75rem}
  label{font-size:.85rem;color:var(--mut)}
  input,textarea{width:100%;background:var(--sur);border:0;border-radius:.7rem;padding:.85rem;color:var(--fg);font:inherit}
  textarea{min-height:5.5rem;resize:vertical}
  button{background:var(--acc);color:#0C0B09;border:0;border-radius:.7rem;padding:.95rem;font:inherit;font-weight:700;cursor:pointer}
  button[disabled]{opacity:.55;cursor:default}
  #msg{margin-top:1rem;font-size:.9rem}
  .ok{color:var(--acc)} .err{color:#E2725B}
</style></head><body><main>
  <h1>${esc(tutor.headline || 'Book a session')}</h1>
  ${rate ? `<p class="mut">${rate}</p>` : ''}
  ${tutor.bio ? `<p>${esc(tutor.bio)}</p>` : ''}
  ${(tutor.subjects ?? []).length ? `<ul class="subjects">${(tutor.subjects ?? []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}

  <form id="f">
    <div><label for="n">Your name</label><input id="n" name="name" required maxlength="80" autocomplete="name"></div>
    <div><label for="e">Email (so they can reply)</label><input id="e" name="email" type="email" maxlength="200" autocomplete="email"></div>
    <div><label for="m">What would you like help with?</label><textarea id="m" name="note" maxlength="1000"></textarea></div>
    <button type="submit">Request a session</button>
  </form>
  <p id="msg"></p>

<script>
  var f=document.getElementById('f'),msg=document.getElementById('msg'),btn=f.querySelector('button');
  f.addEventListener('submit',function(ev){
    ev.preventDefault();
    btn.disabled=true;msg.className='';msg.textContent='Sending…';
    fetch(${JSON.stringify(c.env.SUPABASE_URL + '/functions/v1/learn-guest-booking')},{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({slug:${JSON.stringify(slug)},name:f.name.value,email:f.email.value,note:f.note.value})
    }).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})})
     .then(function(o){
       if(!o.ok){throw new Error(o.j&&o.j.error||'Could not send that request')}
       f.style.display='none';msg.className='ok';
       msg.textContent='Sent. They will get in touch by email.';
     })
     .catch(function(err){btn.disabled=false;msg.className='err';msg.textContent=err.message});
  });
</script>
</main></body></html>`;

  return c.html(html, 200, { 'cache-control': 'public, max-age=120' });
});

// ── today's daily question ──────────────────────────────────────────────────
// Registered BEFORE the user-auth middleware: downloadecho.com shows the real
// question to visitors who have no account, which is the point. The page says
// "one question a day, the same for everyone" — serving the actual sentence
// turns that from a claim into something a visitor can check by installing.
//
// A plain select, never public.ensure_daily_question(). That RPC is granted to
// anon and INSERTS when a row is missing, so a marketing page pointed at it
// would be a public write endpoint taking an arbitrary date. The bank is seeded
// a year ahead (20260727120000), so reading is enough.
//
// Proxied rather than called from the browser so a spike costs Supabase one
// read per colo per day instead of one per visitor.
app.get('/daily-question', async (c) => {
  // Postgres compares against current_date, which is UTC — the page must use
  // the same day or it shows a different question than the app does.
  const date = new Date().toISOString().slice(0, 10);

  let question: string | null = null;
  try {
    const res = await fetch(
      `${c.env.SUPABASE_URL}/rest/v1/daily_questions?active_date=eq.${date}&select=question&limit=1`,
      { headers: { apikey: c.env.SUPABASE_ANON_KEY } },
    );
    if (res.ok) question = (await res.json<{ question: string }[]>())[0]?.question ?? null;
  } catch {
    // Falls through to null: the page keeps its own written copy, so the
    // section degrades to what it says today rather than showing an error.
  }

  // Expire exactly at UTC midnight. A fixed max-age would let an edge copy
  // taken late in the day serve yesterday's question to tomorrow's visitors.
  // No 60 s floor: in the day's last minute it outlived midnight by up to 59 s
  // (CI caught it at 23:59:41). One second is the least a max-age can say.
  const untilMidnight = Math.ceil((Date.parse(`${date}T00:00:00Z`) + 86_400_000 - Date.now()) / 1000);

  return c.json({ date, question }, 200, {
    'Cache-Control': `public, max-age=${Math.max(1, untilMidnight)}`,
    // Public, read-only, uncredentialed text that the page fetches from a
    // different origin than the worker.
    'Access-Control-Allow-Origin': '*',
  });
});

// ── user auth ───────────────────────────────────────────────────────────────
app.use('*', async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ error: 'Missing or invalid Authorization header' }, 401);
  }

  const token = authHeader.slice('Bearer '.length);
  const supabaseUrl = c.env.SUPABASE_URL;
  const anonKey = c.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    return c.json({ error: 'Auth is not configured' }, 503);
  }

  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anonKey },
    });
    if (!userRes.ok) return c.json({ error: 'Invalid Supabase token' }, 401);

    const user = await userRes.json<{ id?: string }>();
    if (!user?.id) return c.json({ error: 'Invalid Supabase token' }, 401);

    c.set('user_id', user.id);
    c.set('access_token', token);
    await next();
  } catch {
    return c.json({ error: 'Authentication failed' }, 401);
  }
});

// ── signed upload ───────────────────────────────────────────────────────────
app.get('/upload-url', async (c) => {
  const bucket = c.req.query('bucket');
  const path = c.req.query('path');
  const userId = c.get('user_id');

  if (!bucket || !path) {
    return c.json({ error: 'Missing bucket or path query parameters' }, 400);
  }
  if (!ALLOWED_BUCKETS.includes(bucket as BucketName)) {
    return c.json({ error: 'Invalid bucket' }, 400);
  }
  // Users may only write inside their own directory.
  if (!path.startsWith(`${userId}/`) || path.includes('..')) {
    return c.json({ error: 'Unauthorized path. You can only upload to your own directory.' }, 403);
  }
  if (!uploadPathAllowed(path)) {
    return c.json({ error: 'That file type cannot be uploaded' }, 400);
  }

  const r2Client = new AwsClient({
    accessKeyId: c.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: c.env.AWS_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
  });

  const url = new URL(`https://${c.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}/${path}`);
  url.searchParams.set('X-Amz-Expires', String(UPLOAD_URL_TTL_SECONDS));
  const signedRequest = await r2Client.sign(new Request(url, { method: 'PUT' }), {
    aws: { signQuery: true },
  });

  return c.json({
    signedUrl: signedRequest.url,
    // Served back through this worker's own public read route. The previous
    // value was `https://pub-${R2_ACCOUNT_ID}.r2.dev/${path}` — a placeholder
    // that dropped the bucket segment and used the account id where r2.dev
    // expects a per-bucket public hash, so every URL it produced returned 401.
    // Deriving the origin from the request keeps this correct on workers.dev
    // and on any custom domain without a second binding to keep in sync.
    publicUrl: `${new URL(c.req.url).origin}/media/${bucket}/${path}`,
  });
});

// ── delete your own object ──────────────────────────────────────────────────
app.delete('/object', async (c) => {
  const bucket = c.req.query('bucket');
  const path = c.req.query('path');
  const userId = c.get('user_id');

  if (!bucket || !path) return c.json({ error: 'Missing bucket or path' }, 400);
  if (!ALLOWED_BUCKETS.includes(bucket as BucketName)) {
    return c.json({ error: 'Invalid bucket' }, 400);
  }
  if (!path.startsWith(`${userId}/`) || path.includes('..')) {
    return c.json({ error: 'You can only delete objects in your own directory.' }, 403);
  }

  await bucketBinding(c.env, bucket as BucketName).delete(path);
  return c.json({ ok: true });
});

// ── DM media, gated on conversation membership ──────────────────────────────
// Keys are `${senderId}/${conversationId}/${timestamp}.ext` — three segments.
// This route matched `:userId/:filename` and rejected a filename containing a
// slash, so it could never match a real key. `{.+}` spans the remainder.
app.get('/dm-media/:userId/:key{.+}', async (c) => {
  const currentUserId = c.get('user_id');
  const pathUserId = c.req.param('userId');
  const filename = c.req.param('key');

  // Traversal is still refused; only the segment count changed. The owner id
  // goes into PostgREST filters below, so it has to be a UUID.
  if (filename.includes('..') || !UUID_PATTERN.test(pathUserId)) {
    return c.text('Bad Request', 400);
  }

  // Authorization is delegated to Postgres RLS rather than reimplemented here:
  // the owner reads their own files, and anyone else must be able to see the
  // conversation the key names, asked with their own token.
  if (currentUserId !== pathUserId) {
    const token = c.get('access_token');
    const base = c.env.SUPABASE_URL;
    const headers = { Authorization: `Bearer ${token}`, apikey: c.env.SUPABASE_ANON_KEY };

    // The key must name its conversation, and the caller must be a member of
    // THAT conversation. dm_conversations is readable only by its members
    // (RLS, via is_dm_conversation_member, which covers groups), and the
    // caller's own token is what gets sent. Uploads are confined to the
    // uploader's own folder, so the owner segment cannot be forged; naming a
    // conversation can only expose the uploader's own file to its members.
    //
    // Keys without a conversation (`owner/file`) used to fall back to "do these
    // two people share any conversation?", which let any contact read media the
    // sender posted in other threads. No message references such a key any
    // more, so they are refused rather than served on the looser rule.
    const conversationId = dmConversationFromKey(filename);
    if (!conversationId) return c.text('Forbidden', 403);
    try {
      const convRes = await fetch(
        `${base}/rest/v1/dm_conversations?id=eq.${conversationId}&select=id&limit=1`,
        { headers },
      );
      const member = convRes.ok && ((await convRes.json<unknown[]>())?.length ?? 0) > 0;
      if (!member) return c.text('Forbidden', 403);
    } catch {
      return c.text('Forbidden', 403);
    }
  }

  const object = await c.env.DM_MEDIA_BUCKET.get(`${pathUserId}/${filename}`);
  if (object === null) return c.text('Not Found', 404);

  const stored = new Headers();
  object.writeHttpMetadata(stored);
  const headers = mediaHeaders(stored, filename);
  headers.set('etag', object.httpEtag);
  // Private media must never be cached by a shared cache.
  headers.set('Cache-Control', 'private, max-age=300');
  return new Response(object.body, { headers });
});

// ── private mini-app media ──────────────────────────────────────────────────
// Voice memos and studio captures belong to one person. The app keeps the key
// and asks here for URLs when it shows them, so a URL that leaks (logs, crash
// reports, a screenshot) stops working within the hour. It's a batch, because
// the studio gallery would otherwise pay one worker call and one auth check per
// capture.
app.post('/mini-app-media-urls', async (c) => {
  const userId = c.get('user_id');
  const body = await c.req
    .json<{ paths?: unknown; expiresIn?: unknown }>()
    .catch(() => ({}) as { paths?: unknown; expiresIn?: unknown });
  const paths = Array.isArray(body.paths)
    ? body.paths.filter((p): p is string => typeof p === 'string')
    : [];
  if (paths.length === 0 || paths.length > 100) {
    return c.json({ error: 'Send between 1 and 100 paths' }, 400);
  }
  const ttl = presignTtl(body.expiresIn == null ? undefined : String(body.expiresIn));

  const r2Client = new AwsClient({
    accessKeyId: c.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: c.env.AWS_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
  });

  const urls: Record<string, string> = {};
  for (const path of new Set(paths)) {
    // Someone else's key, or a malformed one, is just left out of the answer.
    // Its absence says nothing either way.
    if (!path.startsWith(`${userId}/`) || !uploadPathAllowed(path)) continue;
    const url = new URL(`https://${c.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/mini-app-media/${path}`);
    url.searchParams.set('X-Amz-Expires', String(ttl));
    const signed = await r2Client.sign(new Request(url, { method: 'GET' }), {
      aws: { signQuery: true },
    });
    urls[path] = signed.url;
  }
  return c.json({ urls, expiresIn: ttl });
});

// ── lecture playback ────────────────────────────────────────────────────────
// A lecture is either a link someone pasted or a video in R2. Either way the
// question "may this person watch it?" is answered by Postgres, not here: the
// row is fetched with the CALLER's own token, so the learn_lectures RLS policy
// (owner, or public, or a learner with a live booking) is the only access rule
// and there is no second copy of it to drift.
//
// Uploads are handed back as a presigned GET rather than proxied. R2's S3
// endpoint serves Range requests natively, which is what lets a player seek in
// a two-hour lecture; proxying would mean reimplementing Range here and paying
// a worker invocation per seek. R2 charges no egress either way.
app.get('/learn-lecture-url', async (c) => {
  const id = c.req.query('id') ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return c.json({ error: 'Invalid lecture id' }, 400);
  }

  const token = c.get('access_token');
  let rows: { source?: string; r2_key?: string | null; external_url?: string | null }[] = [];
  try {
    const res = await fetch(
      `${c.env.SUPABASE_URL}/rest/v1/learn_lectures?id=eq.${id}&select=source,r2_key,external_url&limit=1`,
      { headers: { Authorization: `Bearer ${token}`, apikey: c.env.SUPABASE_ANON_KEY } },
    );
    if (!res.ok) return c.json({ error: 'Lookup failed' }, 502);
    rows = await res.json();
  } catch {
    return c.json({ error: 'Lookup failed' }, 502);
  }

  // RLS returning nothing is indistinguishable from the row not existing, and
  // that is the point — "not found" leaks less than "forbidden".
  const lecture = rows[0];
  if (!lecture) return c.json({ error: 'Not found' }, 404);

  if (lecture.source === 'link') {
    return c.json({ kind: 'link', url: lecture.external_url });
  }
  if (!lecture.r2_key) return c.json({ error: 'Lecture has no file' }, 409);

  const r2Client = new AwsClient({
    accessKeyId: c.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: c.env.AWS_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
  });

  const url = new URL(
    `https://${c.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/learn-lectures/${lecture.r2_key}`,
  );
  // Long enough to watch a lecture without the URL dying mid-playback, short
  // enough that a copied link stops working the same day.
  url.searchParams.set('X-Amz-Expires', String(LECTURE_URL_TTL_SECONDS));

  const signed = await r2Client.sign(new Request(url, { method: 'GET' }), {
    aws: { signQuery: true },
  });

  return c.json({ kind: 'upload', url: signed.url, expiresIn: LECTURE_URL_TTL_SECONDS });
});

/**
 * Scheduled: delete user uploads over their bucket's ceiling (see sizeCaps.ts).
 * One bucket failing is logged and does not stop the rest.
 */
async function sweepOversizedUploads(env: Bindings): Promise<void> {
  const enforce = env.SIZE_SWEEP_ENFORCE === 'true';
  for (const name of ALLOWED_BUCKETS) {
    try {
      const r = await sweepOversized(bucketBinding(env, name), OBJECT_SIZE_CAPS[name], enforce);
      for (const o of r.oversized) {
        console.warn(`[size-sweep] ${enforce ? 'deleted' : 'would delete'} ${name}/${o.key} (${o.size} bytes, cap ${OBJECT_SIZE_CAPS[name]})`);
      }
      console.log(`[size-sweep] ${name}: scanned ${r.scanned}, oversized ${r.oversized.length}, deleted ${r.deleted}${enforce ? '' : ' (log-only)'}`);
    } catch (err) {
      console.error(`[size-sweep] ${name} failed:`, err instanceof Error ? err.message : String(err));
    }
  }
}

// The default export stays the Hono app (tests call app.request); the Workers
// runtime reads `scheduled` off the same object.
export default Object.assign(app, {
  scheduled(_event: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(sweepOversizedUploads(env));
  },
});
