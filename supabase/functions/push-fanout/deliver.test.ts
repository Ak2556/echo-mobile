import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_TYPES } from '../../../lib/notifications/presentation';
import {
  BYPASS_CAP_KINDS,
  DAILY_PUSH_CAP,
  FRIEND_POST_PUSH_CAP,
  capDecision,
  type CapRow,
} from '../../../lib/notifications/routing';
import {
  SKIP_CAP,
  SKIP_LOG_BURST,
  SKIP_MUTED,
  SKIP_NO_PROFILE,
  SKIP_NO_TOKEN,
  deliverNotification,
  resetSkipLog,
  skipLogLine,
  type PushNotification,
} from './deliver';

// What the edge function does with a notification row, with Expo and the database
// stood in for. The cap's arithmetic is covered in lib/notifications/routing.test.ts;
// this file is about what is asked of the database, what is said in the logs, and
// that nothing about the cap can stop a push that should go out. The stand-in
// database answers the way PostgREST would: it applies the filters, the order and
// the limit it is sent, so a wrong query gives a wrong answer here too.

const expo = vi.hoisted(() => ({
  tokens: new Map<string, string[]>(),
  sent: [] as { to: string; priority?: string; channelId?: string; data?: Record<string, unknown> }[][],
}));

vi.mock('../_shared/expoPush.ts', () => ({
  tokensByUser: vi.fn(async () => expo.tokens),
  sendToExpo: vi.fn(async (messages: { to: string }[]) => {
    expo.sent.push(messages as never);
    return { accepted: messages.map((m) => m.to), dead: [], fatal: [] };
  }),
  pruneDeadTokens: vi.fn(async () => {}),
}));

const HOUR = 60 * 60 * 1000;
/** Noon UTC; the day it belongs to starts at DAY. */
const AT = Date.UTC(2026, 11, 2, 12, 0, 0);
const DAY = Date.UTC(2026, 11, 2, 0, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();

interface Call { method: string; args: unknown[] }
interface TableRow { id: string; type: string; created_at: string }
interface Script {
  recipient?: { notification_prefs: Record<string, unknown> | null } | null;
  recipientError?: unknown;
  rows?: TableRow[];
  rowsError?: unknown;
  rowsThrow?: unknown;
  pushTokens?: { platform: string | null }[] | { error: unknown };
  pushTokensThrow?: unknown;
}

/** The rows a notifications query would return: its filters, then its order, then its limit. */
function evaluate(rows: TableRow[], calls: Call[]): TableRow[] {
  let out = rows.slice();
  const time = (r: TableRow) => Date.parse(r.created_at);
  for (const c of calls) {
    if (c.method === 'eq' && c.args[0] === 'type') out = out.filter((r) => r.type === c.args[1]);
    else if (c.method === 'not' && c.args[0] === 'type' && c.args[1] === 'in') {
      const list = String(c.args[2]).slice(1, -1).split(',').map((s) => s.replace(/"/g, ''));
      out = out.filter((r) => list.indexOf(r.type) === -1);
    } else if (c.method === 'gte') out = out.filter((r) => time(r) >= Date.parse(String(c.args[1])));
    else if (c.method === 'lt') out = out.filter((r) => time(r) < Date.parse(String(c.args[1])));
  }
  const orders = calls.filter((c) => c.method === 'order');
  out.sort((a, b) => {
    for (const o of orders) {
      const asc = (o.args[1] as { ascending?: boolean } | undefined)?.ascending !== false;
      const cmp = o.args[0] === 'created_at' ? time(a) - time(b) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      if (cmp !== 0) return asc ? cmp : -cmp;
    }
    return 0;
  });
  const limit = calls.find((c) => c.method === 'limit');
  return limit ? out.slice(0, Number(limit.args[0])) : out;
}

/** A database that answers by table and records how it was asked. */
function fakeDb(script: Script) {
  const queries: { table: string; calls: Call[] }[] = [];
  const answer = (q: { table: string; calls: Call[] }): Promise<unknown> => {
    const select = q.calls.find((c) => c.method === 'select');
    const columns = String(select?.args[0] ?? '');
    if (q.table === 'profiles') {
      if (columns.includes('notification_prefs')) {
        return Promise.resolve({
          data: script.recipient === undefined ? { notification_prefs: {} } : script.recipient,
          error: script.recipientError ?? null,
        });
      }
      return Promise.resolve({ data: { display_name: 'Asha' }, error: null });
    }
    if (q.table === 'notifications') {
      if ((select?.args[1] as { head?: boolean } | undefined)?.head) return Promise.resolve({ count: 3, error: null });
      if (script.rowsThrow !== undefined) return Promise.reject(script.rowsThrow);
      if (script.rowsError !== undefined) return Promise.resolve({ data: null, error: script.rowsError });
      return Promise.resolve({ data: evaluate(script.rows ?? [], q.calls), error: null });
    }
    if (q.table === 'push_tokens') {
      if (script.pushTokensThrow !== undefined) return Promise.reject(script.pushTokensThrow);
      const t = script.pushTokens ?? [];
      return Promise.resolve(Array.isArray(t) ? { data: t, error: null } : { data: null, error: t.error });
    }
    return Promise.resolve({ data: null, error: null });
  };
  const db = {
    from(table: string) {
      const q = { table, calls: [] as Call[] };
      queries.push(q);
      const chain: unknown = new Proxy({}, {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve: (v: unknown) => void, reject: (e: unknown) => void) => answer(q).then(resolve, reject);
          }
          return (...args: unknown[]) => { q.calls.push({ method: String(prop), args }); return chain; };
        },
      });
      return chain;
    },
  };
  /** The queries that read today's rows for the cap: every notifications query that is not the unread count. */
  const replays = () => queries.filter((q) => q.table === 'notifications' && !(q.calls[0]?.args[1] as { head?: boolean } | undefined)?.head);
  return { db: db as never, queries, replays };
}

function note(overrides: Partial<PushNotification> = {}): PushNotification {
  return {
    id: 'n-current',
    created_at: iso(AT).replace('Z', '123+00:00'),
    user_id: 'u1',
    type: 'like',
    actor_id: 'a1',
    target_id: 't1',
    target_kind: 'echo',
    preview: null,
    ...overrides,
  };
}

/** `count` rows of one kind, a minute apart, ending `endsHoursBefore` hours before the current one. */
function rowsOf(type: string, count: number, endsHoursBefore = 1): TableRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `r-${type}-${String(i).padStart(3, '0')}`,
    type,
    created_at: iso(AT - endsHoursBefore * HOUR - (count - 1 - i) * 60_000),
  }));
}

let log: ReturnType<typeof vi.spyOn>;
let err: ReturnType<typeof vi.spyOn>;
const logged = () => log.mock.calls.map((c) => String(c[0]));
const skipLines = () => logged().filter((l) => l.startsWith('push_skip '));

beforeEach(() => {
  expo.tokens = new Map([['u1', ['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]']]]);
  expo.sent = [];
  resetSkipLog();
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  err = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a push that is sent', () => {
  it('goes to every device, at high priority, on the channel for its kind', async () => {
    const { db } = fakeDb({});
    const result = await deliverNotification(db, note());
    expect('outcome' in result).toBe(true);
    expect(expo.sent).toHaveLength(1);
    expect(expo.sent[0].map((m) => m.to)).toEqual(['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]']);
    for (const m of expo.sent[0]) {
      expect(m.priority).toBe('high');
      expect(m.channelId).toBe('social');
      expect(m.data).toMatchObject({ kind: 'like', target_id: 't1' });
    }
    expect(skipLines()).toEqual([]);
  });

  it.each(NOTIFICATION_TYPES)('sends %s at high priority', async (type) => {
    const { db } = fakeDb({});
    await deliverNotification(db, note({ type }));
    expect(expo.sent[0][0].priority).toBe('high');
  });
});

describe('a push that is not sent says why', () => {
  it('names a missing profile, which is not the same as a missing device', async () => {
    const { db } = fakeDb({ recipient: null });
    const result = await deliverNotification(db, note());
    expect(result).toEqual({ skipped: SKIP_NO_PROFILE });
    expect(expo.sent).toEqual([]);
    expect(skipLines()).toHaveLength(1);
  });

  it('names a missing device, and counts what is stored for the account', async () => {
    expo.tokens = new Map();
    const { db } = fakeDb({ pushTokens: [{ platform: 'ios' }, { platform: 'ios' }] });
    const result = await deliverNotification(db, note());
    expect(result).toEqual({ skipped: SKIP_NO_TOKEN, detail: { stored: 2, ios: 2 } });
    expect(skipLines()[0]).toContain('"reason":"no token"');
    expect(skipLines()[0]).toContain('"stored":2,"ios":2');
  });

  it('tells an account that never registered from one whose only devices are iOS', async () => {
    expo.tokens = new Map();
    const none = await deliverNotification(fakeDb({ pushTokens: [] }).db, note());
    expect(none).toEqual({ skipped: SKIP_NO_TOKEN, detail: { stored: 0, ios: 0 } });
    const mixed = await deliverNotification(fakeDb({ pushTokens: [{ platform: 'ios' }, { platform: 'android' }] }).db, note());
    expect(mixed).toEqual({ skipped: SKIP_NO_TOKEN, detail: { stored: 2, ios: 1 } });
  });

  it('still reports a missing device when the diagnostic read fails, or throws', async () => {
    expo.tokens = new Map();
    const { db } = fakeDb({ pushTokens: { error: { code: '57014', message: 'timeout' } } });
    expect(await deliverNotification(db, note())).toEqual({ skipped: SKIP_NO_TOKEN });
    const thrown = fakeDb({ pushTokensThrow: new Error('socket closed') });
    expect(await deliverNotification(thrown.db, note())).toEqual({ skipped: SKIP_NO_TOKEN });
  });

  it('counts a token with no platform as stored, and as not iOS', async () => {
    expo.tokens = new Map();
    const { db } = fakeDb({ pushTokens: [{ platform: null }, { platform: 'android' }] });
    expect(await deliverNotification(db, note())).toEqual({ skipped: SKIP_NO_TOKEN, detail: { stored: 2, ios: 0 } });
  });

  it('names a muted kind, and does not read the day for it', async () => {
    const f = fakeDb({ recipient: { notification_prefs: { likes: false } } });
    const result = await deliverNotification(f.db, note());
    expect(result).toEqual({ skipped: SKIP_MUTED });
    expect(f.replays()).toEqual([]);
    expect(skipLines()[0]).toContain('"reason":"muted by user preference"');
  });

  it('names the cap, with the numbers behind it', async () => {
    const f = fakeDb({ rows: rowsOf('like', 6) });
    const result = await deliverNotification(f.db, note());
    expect(result).toEqual({ skipped: SKIP_CAP, detail: { sent: 6, replayed: 6, limited_by: 'total' } });
    expect(expo.sent).toEqual([]);
    const line = skipLines()[0];
    expect(line).toMatch(/^push_skip \{/);
    expect(JSON.parse(line.slice('push_skip '.length))).toEqual({
      reason: 'daily cap', kind: 'like', notification_id: 'n-current', sent: 6, replayed: 6, limited_by: 'total',
    });
  });

  it('never writes who the recipient is', async () => {
    expo.tokens = new Map([['user-uuid-9f3a', ['ExponentPushToken[ccc]']]]);
    const f = fakeDb({ rows: rowsOf('like', 6) });
    const result = await deliverNotification(f.db, note({ user_id: 'user-uuid-9f3a', actor_id: 'actor-uuid-77b1' }));
    expect(result).toMatchObject({ skipped: SKIP_CAP });
    expect(skipLines()).toHaveLength(1);
    for (const line of skipLines()) {
      expect(line).not.toContain('user-uuid-9f3a');
      expect(line).not.toContain('actor-uuid-77b1');
    }
    expect(skipLogLine('x', { id: 'n1', type: 'like', user_id: 'secret' } as never)).not.toContain('secret');
  });

  it('keeps the wording the runbook quotes', () => {
    expect([SKIP_NO_PROFILE, SKIP_NO_TOKEN, SKIP_MUTED, SKIP_CAP]).toEqual([
      'no profile', 'no token', 'muted by user preference', 'daily cap',
    ]);
  });
});

describe('the daily cap', () => {
  it('asks for today up to this row, oldest first, in two small queries', async () => {
    const f = fakeDb({});
    await deliverNotification(f.db, note());
    const [others, friends] = f.replays().map((q) => q.calls.map((c) => [c.method, ...c.args]));
    const shared = [
      ['select', 'id, type, created_at'],
      ['eq', 'user_id', 'u1'],
      ['gte', 'created_at', iso(DAY)],
      ['lt', 'created_at', iso(AT + 1)],
      ['order', 'created_at', { ascending: true }],
      ['order', 'id', { ascending: true }],
    ];
    expect(f.replays()).toHaveLength(2);
    expect(others).toEqual([
      ...shared,
      ['not', 'type', 'in', '("dm","appeal_resolved","content_removed","report_urgent","rules_reminder","friend_post")'],
      ['limit', DAILY_PUSH_CAP],
    ]);
    expect(friends).toEqual([...shared, ['eq', 'type', 'friend_post'], ['limit', FRIEND_POST_PUSH_CAP]]);
    // Every kind that bypasses the cap is left out of what can use it up.
    for (const kind of BYPASS_CAP_KINDS) expect(String(others[6][3])).toContain(`"${kind}"`);
  });

  it('leaves out the kinds the recipient has muted, so they cannot use up the rows it reads', async () => {
    const f = fakeDb({ recipient: { notification_prefs: { likes: false, mentions: false } } });
    await deliverNotification(f.db, note({ type: 'comment' }));
    const list = String(f.replays()[0].calls.find((c) => c.method === 'not')!.args[2]);
    for (const kind of ['like', 'mention', 'quote']) expect(list).toContain(`"${kind}"`);
    expect(list).not.toContain('"comment"');
  });

  it('reads nine rows at most, however busy the day', async () => {
    const mixed: TableRow[] = [];
    for (const type of ['like', 'comment', 'follow', 'friend_post', 'repost']) mixed.push(...rowsOf(type, 100, 2));
    const f = fakeDb({ rows: mixed });
    const result = await deliverNotification(f.db, note());
    expect(result).toMatchObject({ skipped: SKIP_CAP, detail: { sent: DAILY_PUSH_CAP, replayed: DAILY_PUSH_CAP + FRIEND_POST_PUSH_CAP } });
    const limits = f.replays().map((q) => q.calls.find((c) => c.method === 'limit')!.args[0]);
    expect(limits).toEqual([DAILY_PUSH_CAP, FRIEND_POST_PUSH_CAP]);
  });

  it('is not asked about at all for a message', async () => {
    const f = fakeDb({ rows: rowsOf('like', 20) });
    const result = await deliverNotification(f.db, note({ type: 'dm' }));
    expect('outcome' in result).toBe(true);
    expect(f.replays()).toEqual([]);
  });

  it('is not asked about on the old endpoint, which passes no id or time', async () => {
    const f = fakeDb({ rows: rowsOf('like', 20) });
    const result = await deliverNotification(f.db, note({ id: undefined, created_at: undefined }));
    expect('outcome' in result).toBe(true);
    expect(f.replays()).toEqual([]);
    // Not a failure to be logged on every call: there is nothing to work out.
    expect(err).not.toHaveBeenCalled();
  });

  // The reported symptom: more than six rows in a day shut the door until they aged out.
  it('does not carry a busy evening into the next morning', async () => {
    // Six pushes yesterday evening, and a hundred more rows held back after them.
    const sent = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, type: 'like', created_at: iso(DAY - 6 * HOUR + i * HOUR) }));
    const held = Array.from({ length: 100 }, (_, i) => ({ id: `h${String(i).padStart(3, '0')}`, type: 'like', created_at: iso(DAY - HOUR + i * 30_000) }));
    // By the rule this replaced there were 101 rows in the day and it would have been refused.
    const result = await deliverNotification(fakeDb({ rows: [...sent, ...held] }).db, note({ created_at: iso(DAY + 30 * 60_000) }));
    expect('outcome' in result).toBe(true);
    expect(expo.sent).toHaveLength(1);
  });

  it('holds the seventh push of a day', async () => {
    const result = await deliverNotification(fakeDb({ rows: rowsOf('like', 6) }).db, note({ type: 'comment' }));
    expect(result).toMatchObject({ skipped: SKIP_CAP });
    const sixth = await deliverNotification(fakeDb({ rows: rowsOf('like', 5) }).db, note({ type: 'comment' }));
    expect('outcome' in sixth).toBe(true);
  });

  it('lets a like through after a flood of friend posts', async () => {
    const f = fakeDb({ rows: rowsOf('friend_post', 40) });
    const result = await deliverNotification(f.db, note());
    expect('outcome' in result).toBe(true);
    expect(expo.sent).toHaveLength(1);
  });

  it('holds a fourth friend post, and says it was the kind that stopped it', async () => {
    const f = fakeDb({ rows: rowsOf('friend_post', 3) });
    const result = await deliverNotification(f.db, note({ type: 'friend_post' }));
    expect(result).toEqual({ skipped: SKIP_CAP, detail: { sent: 3, replayed: 3, limited_by: 'kind' } });
  });

  it('does not count a row for a kind the recipient has muted', async () => {
    const f = fakeDb({ recipient: { notification_prefs: { reposts: false } }, rows: rowsOf('repost', 30) });
    const result = await deliverNotification(f.db, note({ type: 'comment' }));
    expect('outcome' in result).toBe(true);
  });

  it('does not count the row it is delivering, even when the database returns it', async () => {
    const own = { id: 'n-current', type: 'like', created_at: iso(AT) };
    const f = fakeDb({ rows: [...rowsOf('like', 5), own] });
    const result = await deliverNotification(f.db, note());
    expect('outcome' in result).toBe(true);
  });

  it('does not count a row made in the same millisecond but after this one', async () => {
    const sameMs = { id: 'zzz', type: 'like', created_at: iso(AT).replace('Z', '900+00:00') };
    const f = fakeDb({ rows: [...rowsOf('like', 5), sameMs] });
    const result = await deliverNotification(f.db, note({ id: 'aaa' }));
    expect('outcome' in result).toBe(true);
  });

  // The cap decides from nine rows, not the day. If that were not enough, a push would
  // be held or let through according to how many rows the day happened to hold.
  describe('over many random days', () => {
    const next = (seed: number) => { let a = seed; return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; }; };

    it('decides every row as the whole day would, from the rows it asks for', async () => {
      let sent = 0;
      let held = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const rand = next(seed);
        const table: TableRow[] = Array.from({ length: 15 + Math.floor(rand() * 60) }, (_, i) => ({
          id: `s${seed}-${String(i).padStart(3, '0')}`,
          type: NOTIFICATION_TYPES[Math.floor(rand() * NOTIFICATION_TYPES.length)],
          created_at: iso(DAY + Math.floor(rand() * 72 * 4) * 15 * 60_000),
        }));
        const prefs = seed % 4 === 0 ? { likes: false, comments: false } : {};
        const all: CapRow[] = table.map((r) => ({ id: r.id, type: r.type, at: Date.parse(r.created_at) }));
        for (const r of table) {
          const result = await deliverNotification(
            fakeDb({ rows: table, recipient: { notification_prefs: prefs } }).db,
            note({ id: r.id, type: r.type, created_at: r.created_at }),
          );
          const expected = capDecision({ rows: all, current: { id: r.id, type: r.type, at: Date.parse(r.created_at) }, prefs });
          expect('outcome' in result, `seed ${seed} ${r.id}`).toBe(expected.push);
          if (expected.push) sent += 1; else held += 1;
        }
      }
      // Not a test of nothing: it saw both outcomes, plenty of times.
      expect(sent).toBeGreaterThan(100);
      expect(held).toBeGreaterThan(100);
    });
  });
});

// A cap that cannot be worked out must not decide anything: the push goes, and the
// job does not throw, because a retry of a job that threw would throw the same way.
describe('when the cap cannot be worked out', () => {
  it('sends when the day cannot be read', async () => {
    const f = fakeDb({ rowsError: { code: '57014', message: 'canceling statement due to statement timeout' } });
    const result = await deliverNotification(f.db, note());
    expect('outcome' in result).toBe(true);
    expect(expo.sent).toHaveLength(1);
    expect(String(err.mock.calls[0][1])).toBe('57014: canceling statement due to statement timeout');
  });

  it('sends when the read itself throws', async () => {
    const result = await deliverNotification(fakeDb({ rowsThrow: new Error('socket closed') }).db, note());
    expect('outcome' in result).toBe(true);
  });

  it('writes the start of the database\'s words and no more', async () => {
    const long = `${'a very long statement '.repeat(40)}SECRET-TAIL`;
    await deliverNotification(fakeDb({ rowsError: { code: '57014', message: long } }).db, note());
    const written = String(err.mock.calls[0][1]);
    expect(written.startsWith('57014: a very long statement')).toBe(true);
    expect(written.length).toBeLessThanOrEqual('57014: '.length + 120);
    expect(written).not.toContain('SECRET-TAIL');
  });

  it('sends when the row has no readable time', async () => {
    const f = fakeDb({ rows: rowsOf('like', 20) });
    const result = await deliverNotification(f.db, note({ created_at: 'yesterday-ish' }));
    expect('outcome' in result).toBe(true);
    expect(f.replays()).toEqual([]);
  });

  it('does not let a failing log line change the decision', async () => {
    log.mockImplementation(() => { throw new Error('stdout closed'); });
    const held = await deliverNotification(fakeDb({ rows: rowsOf('like', 6) }).db, note());
    expect(held).toMatchObject({ skipped: SKIP_CAP });
    const sent = await deliverNotification(fakeDb({}).db, note());
    expect('outcome' in sent).toBe(true);
  });

  it('does not turn an error with no message into a failure of its own', async () => {
    const hostile = { get message(): string { throw new Error('no'); }, get code(): string { throw new Error('no'); } };
    const result = await deliverNotification(fakeDb({ rowsError: hostile }).db, note());
    expect('outcome' in result).toBe(true);
  });
});

describe('how many skips are written down', () => {
  it('stops at a burst, and says how many it left out when the window ends', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    for (let i = 0; i < SKIP_LOG_BURST + 10; i++) {
      const result = await deliverNotification(fakeDb({ recipient: null }).db, note({ id: `n${i}` }));
      expect(result).toEqual({ skipped: SKIP_NO_PROFILE });
    }
    expect(skipLines()).toHaveLength(SKIP_LOG_BURST);
    expect(logged().some((l) => l.startsWith('push_skip_suppressed'))).toBe(false);

    await vi.advanceTimersByTimeAsync(10_000);
    await deliverNotification(fakeDb({ recipient: null }).db, note({ id: 'later' }));
    expect(logged()).toContain('push_skip_suppressed {"count":10}');
    expect(skipLines()).toHaveLength(SKIP_LOG_BURST + 1);
    expect(skipLines()[SKIP_LOG_BURST]).toContain('"notification_id":"later"');
  });

  it('does not make the extra read for a skip it will not write', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    expo.tokens = new Map();
    const tokenReads: number[] = [];
    for (let i = 0; i < SKIP_LOG_BURST + 5; i++) {
      const f = fakeDb({ pushTokens: [{ platform: 'android' }] });
      const result = await deliverNotification(f.db, note({ id: `n${i}` }));
      expect(result).toMatchObject({ skipped: SKIP_NO_TOKEN });
      tokenReads.push(f.queries.filter((q) => q.table === 'push_tokens').length);
    }
    expect(tokenReads.filter((n) => n > 0)).toHaveLength(SKIP_LOG_BURST);
    expect(skipLines()).toHaveLength(SKIP_LOG_BURST);
  });

  it('is not what decides a push: every skip is still a skip', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    const results = [];
    for (let i = 0; i < SKIP_LOG_BURST * 2; i++) {
      results.push(await deliverNotification(fakeDb({ rows: rowsOf('like', 6) }).db, note({ id: `n${i}` })));
    }
    expect(results.every((r) => 'skipped' in r && r.skipped === SKIP_CAP)).toBe(true);
  });
});

describe('lookups that fail are still the caller’s to retry', () => {
  it('throws when the profile cannot be read', async () => {
    const f = fakeDb({ recipientError: { code: '08006', message: 'connection failure' } });
    await expect(deliverNotification(f.db, note())).rejects.toMatchObject({ code: '08006' });
    expect(expo.sent).toEqual([]);
  });
});

// worker/handlers.ts needs Deno and four remote modules to load, so it is read, not run.
describe('the worker hands over what the cap needs', () => {
  const src = readFileSync(join(__dirname, '..', 'worker', 'handlers.ts'), 'utf8');
  const push = src.slice(src.indexOf('const push: Handler'), src.indexOf('const moderation: Handler'));

  it('selects the id and the time with the rest of the row', () => {
    expect(push).toMatch(/\.select\('id, user_id, type, target_id, target_kind, actor_id, preview, created_at'\)/);
  });

  it('passes the whole row on', () => {
    expect(push).toMatch(/deliverNotification\(ctx\.db, n\)/);
  });
});
