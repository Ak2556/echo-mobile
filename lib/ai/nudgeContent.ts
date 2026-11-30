/**
 * Pure content selection for personalized nudges. Kept free of any native
 * imports (expo-notifications, MMKV) so the copy-selection logic is unit-
 * testable in isolation. lib/personalNudges wires this to scheduling.
 *
 * Voice: creative, a little sarcastic, never corporate — a nudge should feel
 * like a witty friend, not a calendar alert. Every slot picks from a pool of
 * variants so the same line never gets stale.
 */

import { type EngagementModel, type Surface, topSurface } from '../retention/engagementModel';
import { miniAppById } from '../mini-apps/miniAppCatalog';
import { type MoodTone, poolFor, fillLine } from '../notifications/moodCopy';

/** Live, best-effort signals gathered at schedule time to pick nudge content.
 *  These are the per-user "reasons" a nudge fires — the more specific, the more
 *  it feels like Echo actually noticed the person, not a broadcast. */
export interface NudgeSignals {
  dailyUnanswered?: boolean;
  streakAtRisk?: { name: string; streak: number } | null;
  unreadDMs?: number;
  newFollowers?: number;
  /** Habits scheduled today but not yet checked off — a concrete "still open" count. */
  habitsRemaining?: number;
  /** Focus-session progress vs today's goal — drives a momentum nudge when partway. */
  focusGoal?: { done: number; goal: number } | null;
  /** The user's strongest active streak — an occasional "look what you built" note. */
  bestStreak?: { name: string; streak: number } | null;
  /** Mini-app ids the user actually uses, most-used/recent first. Drives the
   *  throughout-the-day nudges toward the tools they care about. */
  favoriteMiniApps?: string[];
}

export interface PlannedNudge {
  hour: number;
  surface: Surface | 'chat';
  title: string;
  body: string;
  /** Deep-link route to open on tap (e.g. a specific mini-app). */
  route?: string;
}

interface Line { title: string; body: string; }

/** Pick a random variant. Isolated so scheduling stays deterministic elsewhere. */
function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * How a line is chosen from a pool. `key` names the pool (e.g. "playful:dm") so
 * a caller can keep a shuffle-bag per pool and avoid repeats; the default is a
 * plain random pick.
 */
export type Draw = (key: string, pool: Line[]) => Line;
const randomDraw: Draw = (_key, pool) => pick(pool);

// Interest pools keyed by the surface the user opens most. Each is a grab-bag of
// tones — tease, hype, warm — so repeat exposure doesn't get old.
const SURFACE_POOL: Record<string, Line[]> = {
  dm: [
    { title: 'EchoX', body: 'Got something to say? Your people are a tap away.' },
    { title: 'Your DMs', body: 'Anyone you’ve been meaning to message? Now’s a good time.' },
    { title: 'EchoX', body: 'Your chats are one tap away.' },
    { title: 'Your DMs', body: 'Say hi to someone you haven’t talked to in a while.' },
    { title: 'EchoX', body: 'Pick up a conversation where you left off.' },
    { title: 'EchoX', body: 'Say something clever. Or just say “lol”. We don’t judge (much).' },
  ],
  daily: [
    { title: 'Daily Question', body: 'Today’s question is spicier than usual. Two minutes, big opinions.' },
    { title: 'Daily Question', body: 'Add your take, then see what everyone else said.' },
    { title: 'Daily Question', body: 'Have a hot take? Perfect, we have a place for exactly that.' },
    { title: 'Daily Question', body: 'Today’s question walked in and immediately started drama. Weigh in.' },
    { title: 'Daily Question', body: 'Answer now, or read everyone else’s genius later and quietly seethe.' },
    { title: 'Daily Question', body: 'Two minutes of honesty vs. a lifetime of “what would I have said?” Choose.' },
  ],
  feed: [
    { title: 'EchoX', body: 'Fresh takes landed in your feed. A few are even genuinely good.' },
    { title: 'EchoX', body: 'Your feed did some thinking while you were gone. Come judge it.' },
    { title: 'EchoX', body: 'The feed refreshed and it has opinions. Bold ones.' },
    { title: 'EchoX', body: 'New posts dropped. Statistically one will wreck your productivity. Worth it.' },
    { title: 'EchoX', body: 'Your feed is 60% brilliance, 40% chaos. Come sort them out.' },
  ],
  chat: [
    { title: 'EchoX', body: 'Something rattling around your head? Think it out loud with the AI.' },
    { title: 'EchoX', body: 'Stuck, curious, or just bored? The AI’s awake and weirdly helpful.' },
    { title: 'EchoX', body: 'Ask AI the question you’d never Google in front of people.' },
    { title: 'EchoX', body: 'The AI doesn’t sleep and doesn’t judge. Two rare qualities. Say hi.' },
    { title: 'EchoX', body: 'Brain full? Dump it on the AI and let it untangle the mess.' },
  ],
  tools: [
    { title: 'EchoX', body: 'One tiny tool, one tiny win. Compounding is undefeated.' },
    { title: 'EchoX', body: 'A minute of “actually doing the thing” is right here. Wild concept.' },
    { title: 'EchoX', body: 'Open a tool, feel briefly on top of your life. Fleeting, but real.' },
    { title: 'EchoX', body: 'Productivity is just vibes with a checkbox. Go collect one.' },
    { title: 'EchoX', body: 'Your future self is quietly begging you to open one small tool.' },
  ],
  marketplace: [
    { title: 'Marketplace', body: 'Window-shopping counts as a hobby, right? Browse the marketplace.' },
    { title: 'Marketplace', body: 'Have something you don’t use? List it in a minute.' },
    { title: 'Marketplace', body: 'See what’s for sale near you.' },
    { title: 'Marketplace', body: 'Browse the marketplace. Purely for research, obviously.' },
    { title: 'Marketplace', body: 'Selling something? Post it where your friends already are.' },
  ],
  profile: [
    { title: 'EchoX', body: 'See how your recent posts are doing.' },
    { title: 'EchoX', body: 'Check in on your profile.' },
    { title: 'EchoX', body: 'Your profile is your corner of EchoX. Give it a look.' },
    { title: 'EchoX', body: 'Post something new and see who responds.' },
    { title: 'EchoX', body: 'Got a thought worth sharing? Your profile is waiting for it.' },
  ],
};

function surfaceLine(surface: string, draw: Draw): Line {
  return draw(`playful:${surface}`, SURFACE_POOL[surface] ?? SURFACE_POOL.chat);
}

// Playful, action-oriented copy per mini-app, keyed by catalog id. Anything not
// listed falls back to the app's own name + a couple of generic-but-warm lines.
const MINI_APP_NUDGE_POOL: Record<string, Line[]> = {
  fitness: [
    { title: 'Fitness', body: 'Your workout isn’t going to log itself. Rude, honestly.' },
    { title: 'Move it', body: '30 minutes of sweat now = insufferably smug all evening. Deal?' },
    { title: 'Fitness', body: 'Future you is doing push-ups. Present you is reading this. Close the gap.' },
    { title: 'Move it', body: 'The gym called. Kidding — but your streak didn’t, and it’s worried.' },
    { title: 'Fitness', body: 'Sweat now, brag later. That’s the whole deal.' },
  ],
  habits: [
    { title: 'Habits', body: 'That streak is one tap from surviving another day. No pressure. (Some pressure.)' },
    { title: 'Don’t break the chain', body: 'Your habits miss you. Clingy, but valid. Check in.' },
    { title: 'Habits', body: 'Do it before midnight turns your streak into a cautionary tale.' },
    { title: 'Don’t break the chain', body: 'An unbroken chain is a beautiful thing. Don’t be the reason it snaps.' },
    { title: 'Habits', body: 'Tiny habit, enormous smugness. Go tick the box.' },
  ],
  tasks: [
    { title: 'Tasks', body: 'You wrote it down to do it, not to admire it. Pick one and go.' },
    { title: 'One thing', body: 'Knock out the task you’ve been expertly avoiding. We both know which.' },
    { title: 'Tasks', body: 'Momentum is one checkbox away. Go be alarmingly productive.' },
    { title: 'One thing', body: 'That to-do list isn’t self-aware yet, but it’s close. Feed it a win.' },
    { title: 'Tasks', body: 'One done task buys you guilt-free scrolling later. Economics!' },
  ],
  notes: [
    { title: 'Notes', body: 'That brilliant idea from earlier is about to ghost you. Save it.' },
    { title: 'Capture it', body: 'Brains are for having ideas, not storing them. Jot it down.' },
    { title: 'Notes', body: 'Capture the thought before it joins the graveyard of forgotten genius.' },
    { title: 'Capture it', body: 'Quick — write it down before “I’ll remember” does its usual thing.' },
  ],
  pomodoro: [
    { title: 'Focus', body: '25 minutes, zero doomscrolling, one actual win. Timer’s waiting.' },
    { title: 'Deep work', body: 'Start a focus block before the internet eats your afternoon.' },
    { title: 'Focus', body: 'One pomodoro. Just one. Your attention span can handle a comeback.' },
    { title: 'Deep work', body: 'Focus mode: activate. The distractions will survive without you.' },
  ],
  expenses: [
    { title: 'Money', body: 'Log today’s spending before your budget files a missing-person report.' },
    { title: 'Money', body: 'Where did it all go? Two taps and you’ll actually, horrifyingly, know.' },
    { title: 'Money', body: 'Your wallet kept receipts — emotionally and literally. Log them.' },
    { title: 'Money', body: 'Money doesn’t vanish, it just goes unlogged. Solve the mystery.' },
  ],
  planner: [
    { title: 'Planner', body: 'A day without a plan is just vibes. Give it a shape.' },
    { title: 'Planner', body: 'Block out today before today blocks out you.' },
    { title: 'Planner', body: 'Five minutes of planning saves an hour of “wait, what was I doing?”' },
    { title: 'Planner', body: 'Give your day a spine. It’s flopping around out there.' },
  ],
  'shopping-list': [
    { title: 'Shopping', body: 'Add it now, or “remember” it dramatically in the store aisle later.' },
    { title: 'Shopping', body: 'The list is one item short and you know exactly which. Add it.' },
    { title: 'Shopping', body: 'Write it down before it becomes tomorrow’s “ugh, I forgot the—”.' },
  ],
  learn: [
    { title: 'Learn', body: 'Ten minutes on your path today, or explain it to future-you. Their choice, really.' },
    { title: 'Learn', body: 'Tiny bit of progress beats a heroic session that never happens. Continue?' },
    { title: 'Learn', body: 'Your brain’s been asking for a snack. Feed it a lesson.' },
    { title: 'Learn', body: 'Skip today and the streak forgives you. Once. Don’t test it.' },
  ],
  'voice-memo': [
    { title: 'Voice Memo', body: 'Say the idea out loud before it evaporates. We won’t judge the humming.' },
    { title: 'Voice Memo', body: 'Talk it out. Even geniuses mutter to themselves — allegedly.' },
    { title: 'Voice Memo', body: 'Record the thought now; transcribe the brilliance later.' },
  ],
};

function genericAppLines(name: string): Line[] {
  return [
    { title: name, body: `${name} is right there, quietly plotting to make your day 1% better.` },
    { title: name, body: `A minute in ${name}? Future you sends thanks and a thumbs up.` },
    { title: name, body: `${name} is open for business and mildly disappointed by your absence.` },
    { title: name, body: `Pop into ${name}. Small effort, suspicious amount of payoff.` },
  ];
}

function miniAppNudge(id: string, draw: Draw): { title: string; body: string; route?: string } {
  const app = miniAppById(id);
  const pool = MINI_APP_NUDGE_POOL[id] ?? (app ? genericAppLines(app.name) : SURFACE_POOL.tools);
  const line = draw(`playful:app:${id}`, pool);
  return { title: line.title, body: line.body, route: app ? String(app.route) : undefined };
}

// Live-signal copy. Each returns a random variant; interpolated values (names,
// counts) are always present so the nudge stays specific.
function streakLine(name: string, streak: number): Line {
  return {
    title: 'Streak',
    body: pick([
      `Your ${name} streak (${streak} days) is one lazy night from tragedy. Save it?`,
      `${streak} days of ${name} and you’d fumble it before bed? Bold. Don’t.`,
      `The ${name} streak is watching you procrastinate. ${streak} days. Tick tock.`,
      `${streak} days on ${name}. Snapping it now would be a genuine plot twist. Don’t.`,
      `${name}: ${streak} days strong and quietly begging you not to blow it tonight.`,
    ]),
  };
}

function dailyLine(): Line {
  return {
    title: 'Daily Question',
    body: pick([
      'Today’s question is live and mildly provocative. Add your take before the reveal.',
      'Two minutes, one honest answer, zero regrets. Today’s question is waiting.',
      'Answer now or watch everyone else’s takes and seethe quietly. Your call.',
      'The daily question just walked in swinging. Care to respond?',
      'Everyone’s weighing in. The one missing take is suspiciously yours.',
    ]),
  };
}

function dmLine(n: number): Line {
  if (n === 1) {
    return {
      title: 'EchoX',
      body: pick([
        'You have an unread message and someone slowly losing faith in you. Reply?',
        'One unread message. It will not read itself. Tragically.',
        'A message is sitting in your inbox doing a sad little wait. Go get it.',
        'One message, unread, quietly judging your response time.',
      ]),
    };
  }
  return {
    title: 'EchoX',
    body: pick([
      `${n} unread messages have formed a small, patient mob. Address them?`,
      `${n} unread messages are judging your response time. Prove them wrong.`,
      `${n} messages waiting. That’s not a backlog, that’s a fan base. Reply.`,
      `${n} unread. Your inbox is starting to take it personally.`,
    ]),
  };
}

function habitsRemainingLine(n: number): Line {
  return {
    title: 'Habits',
    body: pick([
      `${n} habit${n === 1 ? '' : 's'} still open today. Future-you is quietly keeping score.`,
      `${n} left on today's habits. Close the loop before midnight files a complaint.`,
      `You've got ${n} habit${n === 1 ? '' : 's'} unchecked. One tap each, disproportionate smugness.`,
      `${n} habit${n === 1 ? '' : 's'} between you and a clean day. Go collect them.`,
    ]),
  };
}

function focusGoalLine(done: number, goal: number): Line {
  const left = Math.max(1, goal - done);
  return {
    title: 'Focus',
    body: pick([
      `${done}/${goal} focus blocks in. ${left} more and today officially counts.`,
      `${done} of ${goal} done — ${left} more focus block${left === 1 ? '' : 's'} and you're there.`,
      `${done} down, ${left} to hit ${goal}. The momentum's already yours; spend it.`,
      `So close: ${done} of ${goal} focus blocks. One more won't hurt (much).`,
    ]),
  };
}

function bestStreakLine(name: string, streak: number): Line {
  return {
    title: 'Habits',
    body: pick([
      `${streak} days on ${name} and climbing. Quietly iconic. Keep it alive?`,
      `${name}: a ${streak}-day streak. That's not luck anymore — that's you. Add today.`,
      `Your ${name} streak hit ${streak} days. Don't make me watch it end. Tap in.`,
    ]),
  };
}

function followersLine(n: number): Line {
  if (n === 1) {
    return { title: 'EchoX', body: pick([
      'Someone new started following you. Excellent taste, clearly. Say hi?',
      'New follower alert. Your work is doing numbers (well, one number).',
      'A new follower appeared. Every empire starts with one loyal subject.',
      'Someone hit follow. Bold of them to trust your posting. Wave back?',
    ]) };
  }
  return { title: 'EchoX', body: pick([
    `${n} people started following you. A modest fan club is forming.`,
    `${n} new followers. Whatever you did, keep doing it.`,
    `${n} people followed you. That’s a small crowd — give them a show.`,
    `${n} new followers rolled in. Your post is echoing.`,
  ]) };
}

/**
 * Choose the content for each planned hour. A strong live signal wins the first
 * slots (most compelling first); remaining slots point at the mini-apps the user
 * actually uses, or their top interest surface when there are none.
 */
/** What the mood check-in changes about a plan; both optional. */
export interface NudgeOptions {
  /** Fresh mood tone, if the person has one. `playful` is today's voice. */
  tone?: MoodTone | null;
  draw?: Draw;
}

export function buildPlannedNudges(
  model: EngagementModel,
  signals: NudgeSignals,
  hours: number[],
  opts: NudgeOptions = {},
): PlannedNudge[] {
  const interest = topSurface(model) ?? 'chat';
  const tone = opts.tone ?? null;
  const draw = opts.draw ?? randomDraw;
  // A rough day gets no streak-guilt: the lines that scold are dropped, not softened.
  const gentle = tone === 'gentle';
  const tonePool = (kind: 'generic' | 'daily' | 'streak' | 'habits') =>
    tone ? poolFor(tone, kind) : null;
  const toneLine = (kind: 'generic' | 'daily' | 'streak' | 'habits', vars: Record<string, string | number> = {}): Line | null => {
    const pool = tonePool(kind);
    return pool ? fillLine(draw(`${tone}:${kind}`, pool), vars) : null;
  };

  const habitsRoute = String(miniAppById('habits')?.route ?? '') || undefined;
  const focusRoute = String(miniAppById('pomodoro')?.route ?? '') || undefined;

  // Ordered by compulsion / time-sensitivity — the most "you, specifically, right
  // now" reasons lead the day's limited slots. Each pushes one candidate; the
  // scheduler uses the first N (N = learned nudge hours).
  const priority: PlannedNudge[] = [];
  if (signals.streakAtRisk && !gentle) {
    const { name, streak } = signals.streakAtRisk;
    const l = toneLine('streak', { name, n: streak }) ?? streakLine(name, streak);
    priority.push({ hour: 0, surface: 'tools', title: l.title, body: l.body, route: habitsRoute });
  }
  if (signals.dailyUnanswered) {
    const l = toneLine('daily') ?? dailyLine();
    priority.push({ hour: 0, surface: 'daily', title: l.title, body: l.body });
  }
  if (!gentle && !signals.streakAtRisk && typeof signals.habitsRemaining === 'number' && signals.habitsRemaining > 0) {
    const l = toneLine('habits', { n: signals.habitsRemaining }) ?? habitsRemainingLine(signals.habitsRemaining);
    priority.push({ hour: 0, surface: 'tools', title: l.title, body: l.body, route: habitsRoute });
  }
  if (!gentle && signals.focusGoal && signals.focusGoal.done > 0 && signals.focusGoal.done < signals.focusGoal.goal) {
    const l = focusGoalLine(signals.focusGoal.done, signals.focusGoal.goal);
    priority.push({ hour: 0, surface: 'tools', title: l.title, body: l.body, route: focusRoute });
  }
  if (signals.unreadDMs && signals.unreadDMs > 0) {
    const l = dmLine(signals.unreadDMs);
    priority.push({ hour: 0, surface: 'dm', title: l.title, body: l.body });
  }
  if (signals.newFollowers && signals.newFollowers > 0) {
    const l = followersLine(signals.newFollowers);
    priority.push({ hour: 0, surface: 'profile', title: l.title, body: l.body });
  }
  if (!gentle && !signals.streakAtRisk && signals.bestStreak && signals.bestStreak.streak >= 5) {
    const { name, streak } = signals.bestStreak;
    const l = toneLine('streak', { name, n: streak }) ?? bestStreakLine(name, streak);
    priority.push({ hour: 0, surface: 'tools', title: l.title, body: l.body, route: habitsRoute });
  }

  const favorites = signals.favoriteMiniApps ?? [];

  return hours.map((hour, i) => {
    const signal = priority[i];
    if (signal) return { ...signal, hour };
    // Fill remaining slots with nudges toward the mini-apps this user actually
    // uses (rotating across them), so the day's pings point at real tools they
    // care about rather than a generic "come back".
    const filler = toneLine('generic');
    if (filler) return { hour, surface: interest, title: filler.title, body: filler.body };
    if (favorites.length > 0) {
      const id = favorites[i % favorites.length];
      const n = miniAppNudge(id, draw);
      return { hour, surface: 'tools', title: n.title, body: n.body, route: n.route };
    }
    const line = surfaceLine(interest, draw);
    return { hour, surface: interest, title: line.title, body: line.body };
  });
}
