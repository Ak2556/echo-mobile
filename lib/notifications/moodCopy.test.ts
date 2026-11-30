import { describe, it, expect } from 'vitest';
import {
  levelToTone, toneForReading, poolFor, fillLine, drawFromBag, checkInReply, toneBody,
  MOOD_FRESH_MS,
  type MoodTone, type SignalKind, type Line, type BagState, type MoodLevel,
} from './moodCopy';

const NOW = new Date('2026-12-01T10:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const H = 60 * 60 * 1000;

describe('levelToTone', () => {
  it('maps 1-2 gentle, 3 playful, 4-5 hype', () => {
    const got = ([1, 2, 3, 4, 5] as MoodLevel[]).map(levelToTone);
    expect(got).toEqual(['gentle', 'gentle', 'playful', 'hype', 'hype']);
  });
});

describe('toneForReading', () => {
  it('is fresh for 36h and not a minute longer', () => {
    expect(MOOD_FRESH_MS).toBe(36 * H);
    expect(toneForReading({ level: 5, at: ago(35 * H + 59 * 60_000) }, NOW)).toBe('hype');
    expect(toneForReading({ level: 5, at: ago(36 * H + 60_000) }, NOW)).toBeNull();
  });
  it('is null for absent, unparsable, or future readings', () => {
    expect(toneForReading(null, NOW)).toBeNull();
    expect(toneForReading({ level: 3, at: 'garbage' }, NOW)).toBeNull();
    expect(toneForReading({ level: 3, at: new Date(NOW.getTime() + 10 * 60_000).toISOString() }, NOW)).toBeNull();
  });
});

describe('drawFromBag', () => {
  it('uses every index exactly once per cycle', () => {
    let bag: BagState = {};
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = drawFromBag(bag, 'k', 6, Math.random);
      bag = r.bag;
      seen.push(r.index);
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it('never opens a new cycle with the line that closed the last one', () => {
    for (let trial = 0; trial < 200; trial++) {
      let bag: BagState = {};
      let prev = -1;
      for (let i = 0; i < 12; i++) {
        const r = drawFromBag(bag, 'k', 4, Math.random);
        expect(r.index).not.toBe(prev);
        prev = r.index;
        bag = r.bag;
      }
    }
  });
  it('heals a corrupt entry instead of throwing', () => {
    const bad: BagState = { k: { remaining: [7, 7, -1], last: 2 } };
    const r = drawFromBag(bad, 'k', 3, () => 0.5);
    expect(r.index).toBeGreaterThanOrEqual(0);
    expect(r.index).toBeLessThan(3);
    const worse = { k: 'nope' } as unknown as BagState;
    expect(() => drawFromBag(worse, 'k', 3, () => 0.5)).not.toThrow();
  });
  it('size 1 always draws 0', () => {
    let bag: BagState = {};
    for (let i = 0; i < 3; i++) {
      const r = drawFromBag(bag, 'k', 1, Math.random);
      expect(r.index).toBe(0);
      bag = r.bag;
    }
  });
});

const TONES: MoodTone[] = ['gentle', 'playful', 'hype'];
const KINDS: SignalKind[] = ['generic', 'daily', 'streak', 'habits'];
const allPools: { tone: MoodTone; kind: SignalKind; lines: Line[] }[] = [];
for (const tone of TONES) for (const kind of KINDS) {
  const lines = poolFor(tone, kind);
  if (lines) allPools.push({ tone, kind, lines });
}

describe('pools', () => {
  it('exist only where the design says', () => {
    const have = allPools.map(p => `${p.tone}:${p.kind}`).sort();
    expect(have).toEqual([
      'gentle:daily', 'gentle:generic',
      'hype:daily', 'hype:generic', 'hype:habits', 'hype:streak',
    ]);
    expect(poolFor('playful', 'generic')).toBeNull();
    expect(poolFor('gentle', 'streak')).toBeNull();
  });
  it('are big enough to feel random', () => {
    const size = (t: MoodTone, k: SignalKind) => poolFor(t, k)!.length;
    expect(size('gentle', 'generic')).toBeGreaterThanOrEqual(12);
    expect(size('hype', 'generic')).toBeGreaterThanOrEqual(12);
    for (const [t, k] of [['gentle', 'daily'], ['hype', 'daily'], ['hype', 'streak'], ['hype', 'habits']] as const) {
      expect(size(t, k)).toBeGreaterThanOrEqual(4);
    }
  });
  it('obey the copy rules', () => {
    // Lock-screen text other people can read must never state or imply how the
    // person feels, so "days like this", "be kind to yourself", "on a roll" and
    // "in the mood" are as banned as "feeling down".
    const banned = /feeling (down|low|sad)|we noticed|your mood|depress|anxi|therap|mental health|diagnos|waiting for you|days like this|slow day|today is a lot|in (the|a) mood|breather|go easy|be kind to yourself|on a roll|big energy|fully charged|good vibes|with this energy|you are (feeling|on|in)/i;
    const bodies = new Set<string>();
    for (const { tone, kind, lines } of allPools) {
      for (const l of lines) {
        const where = `${tone}:${kind} "${l.body}"`;
        const filled = fillLine(l, { name: 'Reading', n: 5 });
        expect(filled.body.split(/\s+/).length, where).toBeLessThanOrEqual(16);
        expect((l.body.match(/!/g) ?? []).length, where).toBeLessThanOrEqual(1);
        expect(banned.test(l.title + ' ' + l.body), where).toBe(false);
        expect(filled.body.includes('{') || filled.body.includes('}'), where).toBe(false);
        expect(bodies.has(l.body), `duplicate ${where}`).toBe(false);
        bodies.add(l.body);
      }
    }
  });
  it('templated pools carry their placeholders', () => {
    expect(poolFor('hype', 'streak')!.every(l => l.body.includes('{name}') && l.body.includes('{n}'))).toBe(true);
    expect(poolFor('hype', 'habits')!.every(l => l.body.includes('{n}'))).toBe(true);
  });
});

describe('fillLine', () => {
  it('replaces every placeholder occurrence', () => {
    const out = fillLine({ title: 'T {name}', body: '{name} is {n}, really {n}' }, { name: 'Ava', n: 3 });
    expect(out).toEqual({ title: 'T Ava', body: 'Ava is 3, really 3' });
  });
});

describe('check-in replies and server body', () => {
  it('every tone has at least 5 short replies', () => {
    for (const tone of TONES) {
      const seen = new Set<string>();
      for (let i = 0; i < 400; i++) {
        const r = checkInReply(tone, () => i / 400);
        expect(r.length).toBeGreaterThan(0);
        expect(r.split(/\s+/).length).toBeLessThanOrEqual(16);
        seen.add(r);
      }
      expect(seen.size).toBeGreaterThanOrEqual(5);
    }
  });
  it('toneBody is null for playful and a pool body otherwise', () => {
    expect(toneBody('playful', () => 0.1)).toBeNull();
    for (const tone of ['gentle', 'hype'] as const) {
      const body = toneBody(tone, () => 0.1);
      expect(poolFor(tone, 'generic')!.map(l => l.body)).toContain(body);
    }
  });
});
