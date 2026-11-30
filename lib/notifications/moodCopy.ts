/**
 * Mood-aware copy for nudges.
 *
 * Shared between the app and the `personalized-fanout` edge function, so it
 * must stay free of Expo and Deno imports — plain TypeScript only, the same
 * contract as ./triggerCopy.ts. Do not add imports here.
 *
 * Mood changes the voice, never the claim: nothing below names or implies how
 * the person feels, and nothing makes a health claim. A low mood gets softer,
 * smaller asks and fewer of them (see nudgePlan), never a harder push.
 *
 * Copy is static on purpose: the AI account is a free tier of ~20 requests/day,
 * so a model call per notification cannot work.
 */

export type MoodLevel = 1 | 2 | 3 | 4 | 5;
export type MoodTone = 'gentle' | 'playful' | 'hype';

/** What the person last tapped. `at` is an ISO timestamp. */
export interface MoodReading { level: MoodLevel; at: string }

export interface Line { title: string; body: string }

/** A tapped mood steers notifications for this long, then we go neutral. */
export const MOOD_FRESH_MS = 36 * 60 * 60 * 1000;

/** Clock skew we forgive before a reading counts as "from the future". */
const FUTURE_SLACK_MS = 5 * 60 * 1000;

export function levelToTone(level: MoodLevel): MoodTone {
  if (level <= 2) return 'gentle';
  if (level === 3) return 'playful';
  return 'hype';
}

/** The tone a reading currently implies, or null if there is none to honour. */
export function toneForReading(reading: MoodReading | null, now: Date): MoodTone | null {
  if (!reading) return null;
  const level = reading.level;
  if (!Number.isInteger(level) || level < 1 || level > 5) return null;
  const at = Date.parse(reading.at);
  if (Number.isNaN(at)) return null;
  const age = now.getTime() - at;
  if (age < -FUTURE_SLACK_MS || age > MOOD_FRESH_MS) return null;
  return levelToTone(level);
}

export type SignalKind = 'generic' | 'daily' | 'streak' | 'habits';

const GENTLE_GENERIC: Line[] = [
  { title: 'Echo', body: 'No pressure today. Echo is here whenever you want a breather.' },
  { title: 'Echo', body: 'One small thing is plenty. Pick the easiest one.' },
  { title: 'Echo', body: 'Take your time. Nothing here is going anywhere.' },
  { title: 'Echo', body: 'A glass of water and one tiny task. That counts as a day.' },
  { title: 'Echo', body: 'Slow day? Slow is allowed. Peek in when you feel like it.' },
  { title: 'Echo', body: 'Your people are around, no replies required. Just a quiet look.' },
  { title: 'Echo', body: 'Small wins count double on days like this. Go find one.' },
  { title: 'Echo', body: 'Echo is lowering the volume today. Come say hi at your own pace.' },
  { title: 'Echo', body: 'Nothing to catch up on. Just a soft nudge to stretch your shoulders.' },
  { title: 'Echo', body: 'Be kind to yourself today. Echo will be kind to you too.' },
  { title: 'Echo', body: 'Not asking for much. Open the app, look around, leave when you like.' },
  { title: 'Echo', body: 'If today is a lot, do half. Half is still something.' },
  { title: 'Echo', body: 'A tiny reminder that you are allowed to go easy on yourself.' },
  { title: 'Echo', body: 'Here when you want company. Quiet company is fine too.' },
];

const GENTLE_DAILY: Line[] = [
  { title: 'Daily Question', body: 'Today’s question is easy on the brain. One line is enough.' },
  { title: 'Daily Question', body: 'A gentle question is up. Answer it in a sentence, or just read.' },
  { title: 'Daily Question', body: 'Today’s question has no wrong answers. Take it slowly.' },
  { title: 'Daily Question', body: 'Today’s question can wait if you need it to. It will still be here.' },
  { title: 'Daily Question', body: 'A small question for a small moment. Answer whenever you like.' },
];

const HYPE_GENERIC: Line[] = [
  { title: 'Echo', body: 'Big energy deserves a stage. Post something, start something.' },
  { title: 'Echo', body: 'Today feels like a good day to be a little bit unstoppable.' },
  { title: 'Echo', body: 'Momentum is a thing. Ride it into something on your list.' },
  { title: 'Echo', body: 'Go tell somebody something great. Echo will hold your coat.' },
  { title: 'Echo', body: 'You are on a roll. Do the thing you have been putting off.' },
  { title: 'Echo', body: 'Spend that energy on something fun. Echo has plenty to offer.' },
  { title: 'Echo', body: 'Good vibes are a limited-time offer. Use them on a tough task.' },
  { title: 'Echo', body: 'Main character hours are open. What are you doing with them?' },
  { title: 'Echo', body: 'Pick one goal and sprint at it. We will cheer from the sidelines.' },
  { title: 'Echo', body: 'Today deserves a proper entrance. Open Echo and make it count.' },
  { title: 'Echo', body: 'Strike while it is good. Tick off something ambitious.' },
  { title: 'Echo', body: 'Share the good news with someone. Good news likes company.' },
  { title: 'Echo', body: 'Fully charged? Spend it on your favorite tool in Echo.' },
  { title: 'Echo', body: 'Your future self would love a head start. Take one right now.' },
];

const HYPE_DAILY: Line[] = [
  { title: 'Daily Question', body: 'Today’s question is begging for a bold take. Bring yours.' },
  { title: 'Daily Question', body: 'You are in a mood to have opinions. Today’s question is ready.' },
  { title: 'Daily Question', body: 'Hot take loaded? Today’s question is the perfect target.' },
  { title: 'Daily Question', body: 'Answer today’s question with full confidence. Accuracy is optional.' },
  { title: 'Daily Question', body: 'Big energy meets a fresh question. Go on, let it rip.' },
];

const HYPE_STREAK: Line[] = [
  { title: '{name}', body: '{n} days of {name} in a row. That is a real streak. Keep it rolling.' },
  { title: '{name}', body: '{name} is at {n} days and climbing. Do not stop now.' },
  { title: '{name}', body: 'Look at that: {n} days of {name}. Add one more today.' },
  { title: '{name}', body: '{n} straight days of {name}. You are building something here.' },
  { title: '{name}', body: 'Day {n} of {name} is yours for the taking. Take it.' },
];

const HYPE_HABITS: Line[] = [
  { title: 'Habits', body: '{n} habits left today and you are in the mood. Knock them out.' },
  { title: 'Habits', body: 'Only {n} to go. With this energy, that is a quick win.' },
  { title: 'Habits', body: '{n} still open. Today feels like a clean sweep kind of day.' },
  { title: 'Habits', body: 'Clear {n} habits now and enjoy the rest of the day guilt-free.' },
  { title: 'Habits', body: '{n} habits are lined up. Go finish them in style.' },
];

const POOLS: Partial<Record<MoodTone, Partial<Record<SignalKind, Line[]>>>> = {
  gentle: { generic: GENTLE_GENERIC, daily: GENTLE_DAILY },
  hype: { generic: HYPE_GENERIC, daily: HYPE_DAILY, streak: HYPE_STREAK, habits: HYPE_HABITS },
};

/**
 * The tone's pool for a kind of nudge, or null when the existing copy should be
 * used. `playful` has no pools — it is today's voice. `gentle` has no streak or
 * habit pools — a rough day gets no streak-guilt.
 */
export function poolFor(tone: MoodTone, kind: SignalKind): Line[] | null {
  return POOLS[tone]?.[kind] ?? null;
}

/** Substitute `{name}`-style placeholders. Unknown placeholders are left alone. */
export function fillLine(line: Line, vars: Record<string, string | number>): Line {
  const sub = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
  return { title: sub(line.title), body: sub(line.body) };
}

// ── shuffle-bag ──────────────────────────────────────────────────────────────

/** Per pool: the indices not yet used this cycle, and the last one drawn. */
export type BagState = Record<string, { remaining: number[]; last: number | null }>;

function validRemaining(entry: unknown, size: number): number[] {
  if (!entry || typeof entry !== 'object') return [];
  const rem = (entry as { remaining?: unknown }).remaining;
  if (!Array.isArray(rem)) return [];
  const seen = new Set<number>();
  for (const v of rem) {
    if (!Number.isInteger(v) || v < 0 || v >= size || seen.has(v)) return [];
    seen.add(v);
  }
  return [...rem] as number[];
}

function validLast(entry: unknown, size: number): number | null {
  if (!entry || typeof entry !== 'object') return null;
  const last = (entry as { last?: unknown }).last;
  return Number.isInteger(last) && (last as number) >= 0 && (last as number) < size ? (last as number) : null;
}

/**
 * Draw one index so every line is used once before any repeats, and a new cycle
 * never opens with the line that closed the last one. A malformed or resized
 * entry is rebuilt rather than trusted — persisted state can be anything.
 */
export function drawFromBag(
  bag: BagState,
  key: string,
  size: number,
  rand: () => number,
): { index: number; bag: BagState } {
  const base: BagState = bag && typeof bag === 'object' ? bag : {};
  if (size <= 1) return { index: 0, bag: { ...base, [key]: { remaining: [], last: 0 } } };

  const entry = base[key];
  let remaining = validRemaining(entry, size);
  const last = validLast(entry, size);

  if (remaining.length === 0) {
    remaining = Array.from({ length: size }, (_, i) => i);
    for (let i = size - 1; i > 0; i--) {
      const j = Math.min(i, Math.floor(rand() * (i + 1)));
      [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
    }
    if (last !== null && remaining[0] === last) [remaining[0], remaining[1]] = [remaining[1], remaining[0]];
  }

  const [index, ...rest] = remaining;
  return { index, bag: { ...base, [key]: { remaining: rest, last: index } } };
}

// ── replies and server copy ──────────────────────────────────────────────────

const REPLIES: Record<MoodTone, string[]> = {
  gentle: [
    'Noted. Go easy on yourself today.',
    'Thanks for telling Echo. Small steps are plenty.',
    'Got it. Echo will keep things low-key.',
    'Okay. No pressure from us today.',
    'Appreciated. Take the day at your own pace.',
    'Noted, quietly. Here if you need a distraction.',
  ],
  playful: [
    'Noted. Echo will pretend it is not taking notes.',
    'Right in the middle. Respectable, honestly.',
    'Got it. A perfectly fine day, then.',
    'Logged. Echo will keep the jokes coming.',
    'Okay then. Echo is on standby for anything fun.',
    'Fair enough. Let us see what the day does.',
  ],
  hype: [
    'Love that. Let us put the energy to work.',
    'Noted. Echo is matching your vibe.',
    'Nice. Today might be a good one.',
    'That is the spirit. Go get something done.',
    'Great. Echo will keep the good momentum going.',
    'Look at you. Carry that into your next task.',
  ],
};

const pickIndex = (len: number, rand: () => number) => Math.min(len - 1, Math.max(0, Math.floor(rand() * len)));

/** The line the check-in card shows right after a tap. */
export function checkInReply(tone: MoodTone, rand: () => number): string {
  const list = REPLIES[tone];
  return list[pickIndex(list.length, rand)];
}

/** Server-side body for a tone, or null where today's interest-matched copy applies. */
export function toneBody(tone: MoodTone, rand: () => number): string | null {
  const pool = poolFor(tone, 'generic');
  if (!pool) return null;
  return pool[pickIndex(pool.length, rand)].body;
}
