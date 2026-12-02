import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BYPASS_CAP_KINDS,
  DAILY_PUSH_CAP,
  DEFAULT_PUSH_PRIORITY,
  FRIEND_POST_PUSH_CAP,
  NORMAL_PRIORITY_KINDS,
  PUSH_DAY_MS,
  bypassesDailyCap,
  capDayStart,
  capDecision,
  kindPushCap,
  mutedKinds,
  prefKeyForKind,
  priorityForKind,
  type CapRow,
} from './routing';
import { NOTIFICATION_TYPES } from './presentation';

const HOUR = 60 * 60 * 1000;
/** 00:00 UTC, the start of a day. Everything below is hours after it. */
const DAY0 = Date.UTC(2026, 11, 2, 0, 0, 0);

let serial = 0;
/** A row `hours` after DAY0. Ids sort in creation order, so a tie is broken the way the clock would have. */
function row(type: string, hours: number, id?: string): CapRow {
  serial += 1;
  return { id: id ?? `n${String(serial).padStart(6, '0')}`, type, at: DAY0 + hours * HOUR };
}

/** `count` rows of one kind, `step` hours apart from `start`. */
function run(type: string, count: number, start = 0, step = 1): CapRow[] {
  return Array.from({ length: count }, (_, i) => row(type, start + i * step));
}

/**
 * The rule this replaced, as it ran: when the job ran, count every notification
 * row from the previous 24 hours (the current one included, and any that arrived
 * while the job waited), whatever became of them, and skip when there were more
 * than six.
 */
const OLD_NOT_COUNTED = ['dm', 'appeal_resolved', 'content_removed'];
function oldRuleAllows(others: CapRow[], current: CapRow, jobDelayMs = 0): boolean {
  if (bypassesDailyCap(current.type)) return true;
  const ranAt = current.at + jobDelayMs;
  let count = 0;
  for (const r of others.concat([current])) {
    if (r.at > ranAt || r.at < ranAt - PUSH_DAY_MS) continue;
    if (OLD_NOT_COUNTED.indexOf(r.type) !== -1) continue;
    count += 1;
  }
  return !(count > DAILY_PUSH_CAP);
}

/** A small seeded generator, so a failing timeline can be reproduced from its seed. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function timeline(seed: number, kinds: readonly string[], size: number, spanHours: number): CapRow[] {
  const next = seeded(seed);
  const rows: CapRow[] = [];
  for (let i = 0; i < size; i++) {
    // Quarter-hour steps, so rows share a timestamp now and then.
    const quarter = Math.floor(next() * spanHours * 4);
    rows.push({
      id: `s${seed}-${String(i).padStart(4, '0')}`,
      type: kinds[Math.floor(next() * kinds.length)],
      at: DAY0 + quarter * 15 * 60 * 1000,
    });
  }
  return rows;
}

describe('priorityForKind', () => {
  it.each(NOTIFICATION_TYPES)('sends %s at high priority', (kind) => {
    expect(priorityForKind(kind)).toBe('high');
  });

  it('sends the broadcast kind, a kind it has never heard of, and no kind at high priority', () => {
    expect(priorityForKind('daily_question')).toBe('high');
    expect(priorityForKind('something_new')).toBe('high');
    expect(priorityForKind(null)).toBe('high');
    expect(priorityForKind(undefined)).toBe('high');
  });

  // Moving a kind to normal priority is a battery decision, so it has to be a visible edit.
  it('has no kind at normal priority until someone puts one there on purpose', () => {
    expect(DEFAULT_PUSH_PRIORITY).toBe('high');
    expect(NORMAL_PRIORITY_KINDS).toEqual([]);
  });
});

describe('bypassesDailyCap', () => {
  it('is exactly the messages and the account decisions', () => {
    expect([...BYPASS_CAP_KINDS].sort()).toEqual(
      ['appeal_resolved', 'content_removed', 'dm', 'report_urgent', 'rules_reminder'],
    );
    for (const kind of BYPASS_CAP_KINDS) expect(bypassesDailyCap(kind)).toBe(true);
  });

  it('leaves every other kind under the cap', () => {
    for (const kind of NOTIFICATION_TYPES) {
      expect(bypassesDailyCap(kind)).toBe(BYPASS_CAP_KINDS.indexOf(kind) !== -1);
    }
    expect(bypassesDailyCap(null)).toBe(false);
    expect(bypassesDailyCap(undefined)).toBe(false);
  });
});

describe('the numbers', () => {
  it('are the ones the docs and the runbook quote', () => {
    expect(DAILY_PUSH_CAP).toBe(6);
    expect(FRIEND_POST_PUSH_CAP).toBe(3);
    expect(PUSH_DAY_MS).toBe(24 * HOUR);
  });

  it('leave room for other kinds beside the friend-post share', () => {
    expect(DAILY_PUSH_CAP - FRIEND_POST_PUSH_CAP).toBeGreaterThanOrEqual(3);
    expect(kindPushCap('friend_post')).toBe(FRIEND_POST_PUSH_CAP);
    expect(kindPushCap(null)).toBeNull();
  });

  // A share is a decision about one kind. Giving another one a share is a product
  // change, and it should have to change this list.
  it('give a share to friend posts and to no other kind', () => {
    expect(NOTIFICATION_TYPES.filter((k) => kindPushCap(k) !== null)).toEqual(['friend_post']);
  });
});

describe('capDayStart', () => {
  it('is 00:00 UTC of the day it falls in', () => {
    expect(capDayStart(DAY0)).toBe(DAY0);
    expect(capDayStart(DAY0 + 10 * HOUR + 123)).toBe(DAY0);
    expect(capDayStart(DAY0 + 24 * HOUR - 1)).toBe(DAY0);
    expect(capDayStart(DAY0 + 24 * HOUR)).toBe(DAY0 + 24 * HOUR);
    expect(new Date(capDayStart(Date.UTC(2026, 5, 15, 23, 59))).toISOString()).toBe('2026-06-15T00:00:00.000Z');
  });
});

describe('mutedKinds', () => {
  const ALL_OFF = { likes: false, comments: false, follows: false, dms: false, reposts: false, mentions: false };

  it('is every kind that has a switch, when every switch is off, and nothing otherwise', () => {
    expect(mutedKinds(ALL_OFF).sort()).toEqual(NOTIFICATION_TYPES.filter((k) => prefKeyForKind(k) !== null).sort());
    expect(mutedKinds({})).toEqual([]);
    expect(mutedKinds(null)).toEqual([]);
    expect(mutedKinds(undefined)).toEqual([]);
  });

  it('follows one switch to the kinds it governs', () => {
    expect(mutedKinds({ likes: false })).toEqual(['like']);
    expect(mutedKinds({ mentions: false }).sort()).toEqual(['mention', 'quote']);
    expect(mutedKinds({ likes: true, comments: 'no' })).toEqual([]);
  });
});

describe('capDecision', () => {
  it('lets the first push of the day through', () => {
    const d = capDecision({ rows: [], current: row('like', 5) });
    expect(d).toEqual({ push: true, sentToday: 0, replayed: 0, limitedBy: null });
  });

  it('lets the sixth push through and holds the seventh', () => {
    const five = run('like', 5);
    expect(capDecision({ rows: five, current: row('comment', 6) }).push).toBe(true);
    const six = run('like', 6);
    const seventh = capDecision({ rows: six, current: row('comment', 7) });
    expect(seventh).toMatchObject({ push: false, sentToday: 6, limitedBy: 'total' });
  });

  // The reported symptom. Seven rows in a day used to shut the door for as long as
  // those rows stayed inside the 24 hours, because held rows counted too.
  it('does not carry a busy evening into the next morning', () => {
    const yesterday = [...run('like', 6, 14, 1), ...run('like', 40, 20, 0.1)]; // six pushes, then forty rows held
    const current = row('comment', 24.5); // half past midnight UTC
    const d = capDecision({ rows: yesterday, current });
    expect(d).toMatchObject({ push: true, sentToday: 0, replayed: 0 });
    // The rule it replaced would still be refusing this push.
    expect(oldRuleAllows(yesterday, current)).toBe(false);
  });

  it('starts a day at 00:00 UTC exactly', () => {
    const full = run('like', 6, 17, 1); // 17:00 to 22:00, all sent
    expect(capDecision({ rows: full, current: row('like', 23.999) }).push).toBe(false);
    expect(capDecision({ rows: full, current: row('like', 24) }).push).toBe(true);
    const todayFull = run('like', 6, 24, 1);
    expect(capDecision({ rows: todayFull, current: row('like', 47.999) }).push).toBe(false);
    expect(capDecision({ rows: todayFull, current: row('like', 48) }).push).toBe(true);
  });

  it('can deliver the cap twice around midnight, which is the price of counting in days', () => {
    const lateRows = run('like', 6, 22, 0.25); // 22:00 to 23:15: the day is full
    const early = run('like', 5, 24, 0.25); // 00:00 to 01:00
    expect(capDecision({ rows: [...lateRows, ...early], current: row('like', 25.25) })).toMatchObject({ push: true, sentToday: 5 });
    expect(capDecision({ rows: [...lateRows, ...early, row('like', 25.25)], current: row('like', 25.5) })).toMatchObject({ push: false, sentToday: 6 });
  });

  it('ignores rows from another day even when it is handed them', () => {
    const rows = [...run('like', 10, -30, 1), ...run('like', 3, 0, 1)];
    expect(capDecision({ rows, current: row('comment', 6) })).toMatchObject({ push: true, sentToday: 3, replayed: 3 });
  });

  it('does not count a kind the recipient has muted', () => {
    const likes = run('like', 12);
    const prefs = { likes: false };
    expect(capDecision({ rows: likes, current: row('comment', 13), prefs })).toMatchObject({ push: true, sentToday: 0 });
    // Without the switch off the same history is a full day.
    expect(capDecision({ rows: likes, current: row('comment', 13) }).push).toBe(false);
    // And the muted kind itself is not pushed.
    expect(capDecision({ rows: [], current: row('like', 13), prefs }).push).toBe(false);
  });

  it('does not count messages or account decisions, and never holds them', () => {
    const noise = [...run('dm', 8), ...run('appeal_resolved', 3, 9), ...run('rules_reminder', 2, 12)];
    expect(capDecision({ rows: noise, current: row('like', 14) }).push).toBe(true);
    const full = run('like', 6);
    for (const kind of BYPASS_CAP_KINDS) {
      expect(capDecision({ rows: full, current: row(kind, 7) }).push).toBe(true);
    }
  });

  describe('friend posts, which arrive once per follower per post', () => {
    it('stop at their share of the day and leave the rest for everyone else', () => {
      const flood = run('friend_post', 20, 0, 0.25);
      const fourth = capDecision({ rows: flood.slice(0, 3), current: row('friend_post', 4) });
      expect(fourth).toMatchObject({ push: false, limitedBy: 'kind' });
      expect(capDecision({ rows: flood.slice(0, 2), current: row('friend_post', 4) }).push).toBe(true);
    });

    // The failure this guards: a person who follows a lot of accounts, and then
    // goes quiet on everything else, used to have the whole day eaten by friend posts.
    it('still let a like, a comment and a follow through after a flood of them', () => {
      const flood = run('friend_post', 30, 0, 0.25); // 7.5 hours of them
      for (const kind of ['like', 'comment', 'follow', 'mention', 'repost']) {
        expect(capDecision({ rows: flood, current: row(kind, 9) }), kind).toMatchObject({ push: true, sentToday: 3 });
      }
    });

    it('hold a fourth even on a day with nothing else, which the old rule delivered', () => {
      const three = run('friend_post', 3);
      const current = row('friend_post', 4);
      expect(capDecision({ rows: three, current }).push).toBe(false);
      expect(oldRuleAllows(three, current)).toBe(true);
    });

    it('count towards the day like anything else', () => {
      const rows = [...run('friend_post', 3), ...run('like', 3, 3)];
      expect(capDecision({ rows, current: row('comment', 7) })).toMatchObject({ push: false, limitedBy: 'total' });
    });

    it('are held for the day being full before they came, not for their share', () => {
      const rows = [...run('like', 6), ...run('friend_post', 4, 7)];
      expect(capDecision({ rows, current: row('friend_post', 12) })).toMatchObject({ push: false, sentToday: 6, limitedBy: 'total' });
    });
  });

  describe('which rows count as before the current one', () => {
    it('ignores rows that came after it, as the job for it could not have seen them', () => {
      const before = run('like', 5, 0);
      const after = run('like', 5, 10);
      const current = row('comment', 6);
      expect(capDecision({ rows: [...before, ...after], current }))
        .toEqual(capDecision({ rows: before, current }));
    });

    it('never counts the current row against itself', () => {
      const current = row('comment', 6);
      const rows = [...run('like', 5, 0), current];
      expect(capDecision({ rows, current })).toMatchObject({ push: true, sentToday: 5 });
    });

    it('breaks a tie by id, the same way for every job', () => {
      const a: CapRow = { id: 'a', type: 'like', at: DAY0 + 6 * HOUR };
      const b: CapRow = { id: 'b', type: 'like', at: DAY0 + 6 * HOUR };
      const five = run('like', 5, 0, 1); // five earlier pushes
      expect(capDecision({ rows: [...five, b], current: a }).push).toBe(true);
      // a is first of the pair and takes the sixth place; b would be the seventh.
      expect(capDecision({ rows: [...five, a], current: b })).toMatchObject({ push: false, limitedBy: 'total' });
    });

    it('does not depend on the order the rows arrive in', () => {
      const rows = [...run('like', 4), ...run('friend_post', 4, 4), ...run('comment', 3, 8)];
      const current = row('follow', 12);
      const forward = capDecision({ rows, current });
      expect(forward.push).toBe(false);
      expect(capDecision({ rows: rows.slice().reverse(), current })).toEqual(forward);
      const shuffled = rows.slice().sort((x, y) => (x.id.charCodeAt(5) % 3) - (y.id.charCodeAt(5) % 3));
      expect(capDecision({ rows: shuffled, current })).toEqual(forward);
    });

    it('drops rows it cannot read instead of failing on them', () => {
      const good = run('like', 6);
      const junk = [
        { id: 'x1', type: 'like', at: Number.NaN },
        { id: 'x2', type: 'like', at: Number.POSITIVE_INFINITY },
        { id: 'x3', type: 'like', at: undefined },
        { id: 7, type: 'like', at: DAY0 },
        { id: 'x5', type: null, at: DAY0 },
        null,
        undefined,
      ] as unknown as CapRow[];
      const current = row('comment', 7);
      expect(capDecision({ rows: [...good, ...junk], current })).toEqual(capDecision({ rows: good, current }));
    });

    it('lets a push through when its own time cannot be read', () => {
      const bad = { id: 'x', type: 'like', at: Number.NaN };
      expect(capDecision({ rows: run('like', 20), current: bad })).toEqual({ push: true, sentToday: 0, replayed: 0, limitedBy: null });
    });
  });

  it('honours the numbers it is given', () => {
    const rows = run('like', 2);
    expect(capDecision({ rows, current: row('like', 3), cap: 2 }).push).toBe(false);
    expect(capDecision({ rows, current: row('like', 3), cap: 3 }).push).toBe(true);
    // A one-hour "day": the likes at 0h and 1h are in other days than 3h.
    expect(capDecision({ rows, current: row('like', 3), cap: 2, dayMs: HOUR }).push).toBe(true);
  });

  it('reports how much it looked at', () => {
    const d = capDecision({ rows: [...run('like', 4), ...run('dm', 2, 4)], current: row('like', 7) });
    expect(d.replayed).toBe(6);
    expect(d.sentToday).toBe(4);
  });

  describe('over many random days', () => {
    const KINDS = NOTIFICATION_TYPES;
    const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

    it('never lets more than six pushes through in a day, nor more than three friend posts', () => {
      for (const seed of SEEDS) {
        const rows = timeline(seed, KINDS, 40 + (seed % 60), 96);
        const prefs = seed % 3 === 0 ? { likes: false, reposts: false } : undefined;
        // Every row's own decision, taken the way each job takes it: against the table as it stands.
        const pushed = rows.filter((r) => capDecision({ rows, current: r, prefs }).push && !bypassesDailyCap(r.type));
        const days = new Set(pushed.map((r) => capDayStart(r.at)));
        for (const day of days) {
          const today = pushed.filter((r) => capDayStart(r.at) === day);
          expect(today.length, `seed ${seed}`).toBeLessThanOrEqual(DAILY_PUSH_CAP);
          expect(today.filter((r) => r.type === 'friend_post').length, `seed ${seed}`).toBeLessThanOrEqual(FRIEND_POST_PUSH_CAP);
        }
      }
    });

    it('gives every job the same answer whether or not later rows exist yet', () => {
      for (const seed of SEEDS) {
        const rows = timeline(seed, KINDS, 30 + (seed % 40), 72);
        for (const r of rows) {
          const seenThen = rows.filter((x) => x.at < r.at || (x.at === r.at && x.id < r.id));
          expect(capDecision({ rows: seenThen, current: r }), `seed ${seed} ${r.id}`)
            .toEqual(capDecision({ rows, current: r }));
        }
      }
    });

    // What the database is asked for is not the day's rows but at most nine of them:
    // the first six of the kinds with no share of their own, and the first three friend
    // posts, muted kinds and bypass kinds left out. If that were not enough the answer
    // would change with the volume of the day, and this is the test that would say so.
    it('is the same from the nine rows the database is asked for as from the whole day', () => {
      for (const seed of SEEDS) {
        const rows = timeline(seed, KINDS, 20 + (seed % 120), 72);
        const prefs = seed % 4 === 0 ? { likes: false, comments: false, mentions: false } : undefined;
        const muted = mutedKinds(prefs);
        const eligible = (r: CapRow) => !bypassesDailyCap(r.type) && muted.indexOf(r.type) === -1;
        for (const r of rows) {
          const before = rows
            .filter((x) => x.at >= capDayStart(r.at) && (x.at < r.at || (x.at === r.at && x.id <= r.id)))
            .sort((x, y) => (x.at !== y.at ? x.at - y.at : x.id < y.id ? -1 : 1));
          const others = before.filter((x) => eligible(x) && x.type !== 'friend_post').slice(0, DAILY_PUSH_CAP);
          const friends = before.filter((x) => x.type === 'friend_post').slice(0, FRIEND_POST_PUSH_CAP);
          const whole = capDecision({ rows, current: r, prefs });
          const bounded = capDecision({ rows: [...others, ...friends], current: r, prefs });
          expect({ push: bounded.push, sent: bounded.sentToday, by: bounded.limitedBy }, `seed ${seed} ${r.id}`)
            .toEqual({ push: whole.push, sent: whole.sentToday, by: whole.limitedBy });
          expect(others.length + friends.length).toBeLessThanOrEqual(DAILY_PUSH_CAP + FRIEND_POST_PUSH_CAP);
        }
      }
    });

    // The point of the change is to hold back fewer pushes, not more. The one kind
    // that can now be held where it used to pass is friend_post, which has its own
    // share, so it is left out here and covered above.
    it('delivers everything the old rule delivered, outside friend posts', () => {
      const kinds = KINDS.filter((k) => k !== 'friend_post');
      for (const seed of SEEDS) {
        const rows = timeline(seed, kinds, 20 + (seed % 50), 72);
        for (const r of rows) {
          // What the table held when the old job ran: everything created up to this instant, ties included.
          const others = rows.filter((x) => x !== r && x.at <= r.at);
          if (oldRuleAllows(others, r)) {
            expect(capDecision({ rows, current: r }).push, `seed ${seed} ${r.id}`).toBe(true);
          }
        }
      }
    });
  });

  // A job that waited (retries back off, and a stale one is dropped only after six
  // hours) judged by the clock at the time it ran, so rows that arrived in the
  // meantime counted against it. They are not part of its past any more.
  it('does not hold a late job for rows that arrived while it waited', () => {
    const before = run('like', 5, 0);
    const current = row('comment', 6);
    const whileWaiting = [row('like', 6.05), row('like', 6.1)];
    expect(oldRuleAllows([...before, ...whileWaiting], current, 0.2 * HOUR)).toBe(false);
    expect(capDecision({ rows: [...before, ...whileWaiting], current }).push).toBe(true);
  });
});

// routing.ts is read by the app (Hermes) and by the edge functions (Deno) from one
// file. A helper one of them lacks does not fail a build; it fails on a phone.
describe('routing.ts stays loadable on both runtimes', () => {
  const src = readFileSync(join(__dirname, 'routing.ts'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('imports nothing', () => {
    expect(code).not.toMatch(/^\s*import\s/m);
    expect(code).not.toMatch(/\brequire\(/);
  });

  it('uses no array helper newer than Hermes ships', () => {
    expect(code).not.toMatch(/\.(toSorted|toReversed|toSpliced|findLast|findLastIndex|with)\(/);
    expect(code).not.toMatch(/\.at\(/);
    expect(code).not.toMatch(/\bstructuredClone\b|\bObject\.groupBy\b/);
  });
});
