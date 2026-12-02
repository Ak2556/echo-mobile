import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the side-effecting deps so we can unit-test pure intent→action mapping.
// vi.hoisted lets the (hoisted) vi.mock factories reference these spies.
const h = vi.hoisted(() => ({
  push: vi.fn(), dismissTo: vi.fn(), back: vi.fn(),
  setTheme: vi.fn(), setDarkMode: vi.fn(), setFeedScope: vi.fn(), setAppLanguage: vi.fn(),
  setNotificationsEnabled: vi.fn(), setHapticEnabled: vi.fn(), setPrivateAccount: vi.fn(),
}));
const { push, setTheme, setDarkMode, setFeedScope, setAppLanguage,
  setNotificationsEnabled, setHapticEnabled, setPrivateAccount } = h;

// canDismiss is true: a screen sits over the tabs, so openRoute goes back to the tab bar with dismissTo,
// which is what the tab assertions below check. (Already on a tab it switches with navigate instead.)
vi.mock('expo-router', () => ({
  router: { push: h.push, dismissTo: h.dismissTo, back: h.back, canGoBack: () => true, canDismiss: () => true },
}));
vi.mock('../../store/useAppStore', () => ({
  useAppStore: {
    getState: () => ({
      setTheme: h.setTheme, setDarkMode: h.setDarkMode, setFeedScope: h.setFeedScope, setAppLanguage: h.setAppLanguage,
      setNotificationsEnabled: h.setNotificationsEnabled, setHapticEnabled: h.setHapticEnabled, setPrivateAccount: h.setPrivateAccount,
      // current values (for toggles voiced without an explicit on/off)
      notificationsEnabled: true, hapticEnabled: false, privateAccount: false,
    }),
  },
}));
// tts pulls React Native; stub it so importing the dispatcher stays pure.
vi.mock('../mini-apps/tts', () => ({ speakSequence: vi.fn(), speak: vi.fn(), stopSpeaking: vi.fn() }));

import { dispatchVoiceIntent } from './dispatch';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const res = (intent: string, args: Record<string, unknown> = {}) =>
  ({ transcript: '', locale: 'hi', intent, args, reply: 'ok' } as any);

beforeEach(() => vi.clearAllMocks());

describe('voice dispatch — navigate (English · Devanagari · Romanized)', () => {
  const cases: Array<[string, string]> = [
    ['home', '/(tabs)/home'], ['होम', '/(tabs)/home'], ['ghar', '/(tabs)/home'],
    ['messages', '/messages'], ['मैसेज', '/messages'], ['sandesh', '/messages'],
    ['settings', '/settings'], ['सेटिंग', '/settings'], ['सेटिंग्स', '/settings'],
    ['profile', '/(tabs)/you'], ['प्रोफ़ाइल', '/(tabs)/you'], ['खाता', '/(tabs)/you'],
    ['market', '/mini-apps/marketplace'], ['बाज़ार', '/mini-apps/marketplace'], ['dukan', '/mini-apps/marketplace'],
    ['notifications', '/(tabs)/notifications'], ['सूचनाएं', '/(tabs)/notifications'],
    ['bookmarks', '/bookmarks'], ['बुकमार्क', '/bookmarks'],
    ['tools', '/(tabs)/apps'], ['टूल्स', '/(tabs)/apps'],
  ];
  it.each(cases)('%s → %s', (dest, route) => {
    const o = dispatchVoiceIntent(res('navigate', { destination: dest }));
    expect(o.handled).toBe(true);
    expect(o.navigatedTo).toBe(route);
  });
  it('handles a full Hindi sentence with the word inside', () => {
    const o = dispatchVoiceIntent(res('navigate', { destination: 'मुझे होम पर ले चलो' }));
    expect(o.navigatedTo).toBe('/(tabs)/home');
  });
  it('returns not-handled for an unknown destination', () => {
    expect(dispatchVoiceIntent(res('navigate', { destination: 'xyzzy' })).handled).toBe(false);
  });
  it('goes back to the tab bar for a tab and pushes any other screen', () => {
    // A push to a tab from a screen outside the tabs stacked a second tab bar.
    dispatchVoiceIntent(res('navigate', { destination: 'home' }));
    expect(h.dismissTo).toHaveBeenCalledWith('/(tabs)/home');
    expect(push).not.toHaveBeenCalled();
    dispatchVoiceIntent(res('navigate', { destination: 'settings' }));
    expect(push).toHaveBeenCalledWith('/settings');
  });
});

describe('voice dispatch — open_mini_app (all 22, Hindi)', () => {
  const cases: Array<[string, string]> = [
    ['pomodoro', '/mini-apps/pomodoro'], ['टाइमर', '/mini-apps/pomodoro'], ['samay', '/mini-apps/pomodoro'],
    ['tasks', '/mini-apps/tasks'], ['टास्क', '/mini-apps/tasks'], ['काम', '/mini-apps/tasks'],
    ['notes', '/mini-apps/notes'], ['नोट', '/mini-apps/notes'],
    ['habits', '/mini-apps/habits'], ['आदत', '/mini-apps/habits'],
    ['expenses', '/mini-apps/expenses'], ['खर्च', '/mini-apps/expenses'], ['पैसा', '/mini-apps/expenses'],
    ['fitness', '/mini-apps/fitness'], ['कसरत', '/mini-apps/fitness'], ['व्यायाम', '/mini-apps/fitness'],
    ['learn', '/mini-apps/learn'], ['पढ़ाई', '/mini-apps/learn'], ['सीखो', '/mini-apps/learn'],
    ['planner', '/mini-apps/planner'], ['योजना', '/mini-apps/planner'],
    ['world-clock', '/mini-apps/world-clock'], ['घड़ी', '/mini-apps/world-clock'], ['समय क्षेत्र', '/mini-apps/world-clock'],
    ['calculator', '/mini-apps/calculator'], ['हिसाब', '/mini-apps/calculator'],
    ['shopping-list', '/mini-apps/shopping-list'], ['खरीदारी', '/mini-apps/shopping-list'],
    ['voice-memo', '/mini-apps/voice-memo'], ['रिकॉर्ड', '/mini-apps/voice-memo'],
    ['camera', '/mini-apps/studio'], ['कैमरा', '/mini-apps/studio'],
    // Catalogued 2026-09-03. These routes existed all along but were absent
    // from MINI_APP_CATALOG, which is the list matchMiniApp walks — so voice
    // could not open them at all.
    ['bill-splitter', '/mini-apps/bill-splitter'], ['split', '/mini-apps/bill-splitter'], ['बिल', '/mini-apps/bill-splitter'],
    ['bmi', '/mini-apps/bmi'], ['वज़न', '/mini-apps/bmi'],
    ['converter', '/mini-apps/converter'], ['convert', '/mini-apps/converter'], ['बदलो', '/mini-apps/converter'],
    ['color-tools', '/mini-apps/color-tools'], ['palette', '/mini-apps/color-tools'], ['रंग', '/mini-apps/color-tools'],
    ['json-formatter', '/mini-apps/json-formatter'], ['json', '/mini-apps/json-formatter'],
    ['dice', '/mini-apps/dice'], ['roll', '/mini-apps/dice'], ['पासा', '/mini-apps/dice'],
  ];
  it.each(cases)('%s → %s', (app, route) => {
    const o = dispatchVoiceIntent(res('open_mini_app', { app }));
    expect(o.handled).toBe(true);
    expect(o.navigatedTo).toBe(route);
  });
  it('passes an in-app action + free-text value through as params (Hindi)', () => {
    dispatchVoiceIntent(res('open_mini_app', { app: 'tasks', action: 'add', value: 'दूध लाना' }));
    expect(push).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/mini-apps/tasks', params: { vAction: 'add', vValue: 'दूध लाना' } }),
    );
  });
});

describe('voice dispatch — set_theme actually flips dark mode (Hindi)', () => {
  it('light / लाइट → light mode', () => {
    for (const t of ['light', 'लाइट', 'उजाला', 'safed']) {
      vi.clearAllMocks();
      const o = dispatchVoiceIntent(res('set_theme', { theme: t }));
      expect(o.handled).toBe(true);
      expect(setDarkMode).toHaveBeenCalledWith(false);
      expect(setTheme).toHaveBeenCalledWith('light');
    }
  });
  it('dark / डार्क → dark mode', () => {
    for (const t of ['dark', 'डार्क', 'काला', 'raat']) {
      vi.clearAllMocks();
      const o = dispatchVoiceIntent(res('set_theme', { theme: t }));
      expect(o.handled).toBe(true);
      expect(setDarkMode).toHaveBeenCalledWith(true);
      expect(setTheme).toHaveBeenCalledWith('midnight');
    }
  });
});

describe('voice dispatch — set_feed (Hindi)', () => {
  const cases: Array<[string, string]> = [
    ['for you', 'semantic'], ['आपके लिए', 'semantic'],
    ['trending', 'forYou'], ['ट्रेंडिंग', 'forYou'],
    ['following', 'following'], ['फॉलोइंग', 'following'],
    ['latest', 'latest'], ['हालिया', 'latest'], ['naya', 'latest'],
  ];
  it.each(cases)('%s → scope %s', (scope, expected) => {
    const o = dispatchVoiceIntent(res('set_feed', { scope }));
    expect(o.handled).toBe(true);
    expect(setFeedScope).toHaveBeenCalledWith(expected);
  });
});

describe('voice dispatch — toggle_setting (Hindi + on/off)', () => {
  it('नोटिफिकेशन बंद → setNotificationsEnabled(false)', () => {
    dispatchVoiceIntent(res('toggle_setting', { setting: 'नोटिफिकेशन', value: 'बंद' }));
    expect(setNotificationsEnabled).toHaveBeenCalledWith(false);
  });
  it('हैप्टिक चालू → setHapticEnabled(true)', () => {
    dispatchVoiceIntent(res('toggle_setting', { setting: 'हैप्टिक', value: 'चालू' }));
    expect(setHapticEnabled).toHaveBeenCalledWith(true);
  });
  it('प्राइवेट अकाउंट (no value) → toggles from current false to true', () => {
    dispatchVoiceIntent(res('toggle_setting', { setting: 'प्राइवेट अकाउंट' }));
    expect(setPrivateAccount).toHaveBeenCalledWith(true);
  });
  it('unknown setting → not handled', () => {
    expect(dispatchVoiceIntent(res('toggle_setting', { setting: 'nonsense' })).handled).toBe(false);
  });
});

describe('voice dispatch — theme phrased as a toggle ("लाइट मोड ऑन करो")', () => {
  it('light mode on (toggle_setting) → real light-mode change, not a no-op', () => {
    for (const s of ['light mode', 'लाइट मोड', 'लाइट']) {
      vi.clearAllMocks();
      const o = dispatchVoiceIntent(res('toggle_setting', { setting: s, value: 'on' }));
      expect(o.handled).toBe(true);
      expect(setDarkMode).toHaveBeenCalledWith(false);
      expect(setTheme).toHaveBeenCalledWith('light');
    }
  });
  it('dark mode on (toggle_setting) → real dark-mode change', () => {
    vi.clearAllMocks();
    const o = dispatchVoiceIntent(res('toggle_setting', { setting: 'डार्क मोड', value: 'on' }));
    expect(o.handled).toBe(true);
    expect(setDarkMode).toHaveBeenCalledWith(true);
    expect(setTheme).toHaveBeenCalledWith('midnight');
  });
});

describe('voice dispatch — transcript fallback (forgiving of odd phrasing)', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const full = (intent: string, args: Record<string, unknown>, transcript: string) =>
    ({ transcript, locale: 'hi', intent, args, reply: 'ok' } as any);

  it('navigate: empty arg → resolves destination from the transcript', () => {
    expect(dispatchVoiceIntent(full('navigate', {}, 'ले चलो मुझे सेटिंग्स में')).navigatedTo).toBe('/settings');
    expect(dispatchVoiceIntent(full('navigate', {}, 'take me to my messages please')).navigatedTo).toBe('/messages');
  });
  it('open_mini_app: wrong arg → resolves the app from the transcript', () => {
    expect(dispatchVoiceIntent(full('open_mini_app', { app: 'zzz' }, 'पोमोडोरो टाइमर चालू करो')).navigatedTo).toBe('/mini-apps/pomodoro');
  });
  it('set_theme: theme word only in the transcript', () => {
    vi.clearAllMocks();
    dispatchVoiceIntent(full('set_theme', {}, 'लाइट मोड'));
    expect(setDarkMode).toHaveBeenCalledWith(false);
    expect(setTheme).toHaveBeenCalledWith('light');
  });
  it('set_feed: scope only in the transcript', () => {
    dispatchVoiceIntent(full('set_feed', {}, 'ट्रेंडिंग वाला दिखाओ'));
    expect(setFeedScope).toHaveBeenCalledWith('forYou');
  });
  it('toggle_setting: setting + on/off from the transcript', () => {
    dispatchVoiceIntent(full('toggle_setting', {}, 'नोटिफिकेशन बंद कर दो'));
    expect(setNotificationsEnabled).toHaveBeenCalledWith(false);
  });
});

describe('voice dispatch — fuzzy tolerance for ASR slips', () => {
  it('navigate: misspelled destinations still resolve', () => {
    expect(dispatchVoiceIntent(res('navigate', { destination: 'setings' })).navigatedTo).toBe('/settings');
    expect(dispatchVoiceIntent(res('navigate', { destination: 'notificaton' })).navigatedTo).toBe('/(tabs)/notifications');
    expect(dispatchVoiceIntent(res('navigate', { destination: 'bookmars' })).navigatedTo).toBe('/bookmarks');
  });
  it('open_mini_app: misspelled apps still resolve', () => {
    expect(dispatchVoiceIntent(res('open_mini_app', { app: 'pomodro' })).navigatedTo).toBe('/mini-apps/pomodoro');
    expect(dispatchVoiceIntent(res('open_mini_app', { app: 'calculater' })).navigatedTo).toBe('/mini-apps/calculator');
    expect(dispatchVoiceIntent(res('open_mini_app', { app: 'fitnes' })).navigatedTo).toBe('/mini-apps/fitness');
  });
  it('no false positives on unrelated words', () => {
    expect(dispatchVoiceIntent(res('navigate', { destination: 'banana bread' })).handled).toBe(false);
    expect(dispatchVoiceIntent(res('open_mini_app', { app: 'banana' })).handled).toBe(false);
  });
});

describe('voice dispatch — set_language (Hindi)', () => {
  it.each([['हिंदी', 'hi'], ['hindi', 'hi'], ['english', 'en'], ['अंग्रेजी', 'en']])(
    '%s → %s', (lang, code) => {
      const o = dispatchVoiceIntent(res('set_language', { language: lang }));
      expect(o.handled).toBe(true);
      expect(setAppLanguage).toHaveBeenCalledWith(code);
    },
  );
});

/**
 * The gap this catches: a mini-app route can be built, shipped and linked in
 * the floating panel while never being added to MINI_APP_CATALOG — which is
 * the only list matchMiniApp walks. Six apps (bill-splitter, bmi, color-tools,
 * converter, dice, json-formatter) shipped that way and were unreachable by
 * voice, unsearchable in Tools, and invisible to nudge copy, with nothing
 * failing anywhere to say so.
 */
describe('mini-app catalog covers every shipped route', () => {
  it('has an entry for each app/mini-apps/*.tsx screen', async () => {
    const { readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { MINI_APP_CATALOG } = await import('../mini-apps/miniAppCatalog');

    const routes = readdirSync(join(process.cwd(), 'app/mini-apps'))
      .filter(f => f.endsWith('.tsx') && f !== '_layout.tsx')
      .map(f => f.replace(/\.tsx$/, ''))
      .sort();

    const catalogued = MINI_APP_CATALOG.map(a => String(a.route).replace('/mini-apps/', '')).sort();
    const missing = routes.filter(r => !catalogued.includes(r));

    expect(missing, `mini-app screens missing from MINI_APP_CATALOG (unreachable by voice/search): ${missing.join(', ')}`).toEqual([]);
  });

  it('every catalog entry points at a screen that exists', async () => {
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { MINI_APP_CATALOG } = await import('../mini-apps/miniAppCatalog');

    const dangling = MINI_APP_CATALOG
      .map(a => String(a.route).replace('/mini-apps/', ''))
      .filter(id => !existsSync(join(process.cwd(), `app/mini-apps/${id}.tsx`)));

    expect(dangling, `catalog entries with no screen: ${dangling.join(', ')}`).toEqual([]);
  });
});

/**
 * Voice coverage is a promise, so it is enforced rather than remembered.
 *
 * Two failures this catches, both of which shipped:
 *
 *   - DESTINATIONS pointed "market"/"marketplace"/"shop"/"store" and their
 *     Hindi and Punjabi equivalents at /(tabs)/marketplace, a screen that does
 *     not exist — there is no marketplace tab, only app/mini-apps/marketplace.
 *     Eleven phrases across three languages pushed a dead route, and the old
 *     tests asserted that dead route, so the suite defended the bug.
 *   - The Flow tab (app/(tabs)/watch.tsx) had no entry at all, while
 *     lib/voice/localIntent.ts emits destination 'watch' for "video" and
 *     "flow". The on-device fast path produced a destination the dispatcher
 *     could not resolve.
 */
describe('voice destinations', () => {
  it('every destination points at a screen that exists', async () => {
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { DESTINATIONS } = await import('./dispatch');

    const root = process.cwd();
    const dangling = [...new Set(Object.values(DESTINATIONS))].filter((route) => {
      const rel = String(route).replace(/^\//, '').replace(/[()]/g, m => m);
      return !existsSync(join(root, 'app', `${rel}.tsx`))
          && !existsSync(join(root, 'app', rel, 'index.tsx'));
    });

    expect(dangling, `voice destinations with no screen behind them: ${dangling.join(', ')}`).toEqual([]);
  });

  it('reaches the Flow tab, which localIntent already asks for', async () => {
    const { DESTINATIONS } = await import('./dispatch');
    for (const word of ['watch', 'flow', 'video', 'videos']) {
      expect(DESTINATIONS[word], `no voice phrase for "${word}"`).toBe('/(tabs)/watch');
    }
  });

  it('does not navigate on ordinary words that merely contain a key', () => {
    // Plain substring matching sent "explain" to chat via "ai", "your" to the
    // profile via "you", and "postpone" to the composer via "post". The matcher
    // also runs over the whole transcript, so these were live hazards.
    for (const phrase of ['can you explain this', 'that is your choice', 'let me postpone it', 'sometimes i wonder']) {
      const o = dispatchVoiceIntent(res('navigate', { destination: phrase }));
      expect(o.handled, `"${phrase}" should not navigate anywhere`).toBe(false);
    }
  });

  it('still resolves a real destination inside a sentence', () => {
    expect(dispatchVoiceIntent(res('navigate', { destination: 'open my bookmarks please' })).navigatedTo)
      .toBe('/bookmarks');
    expect(dispatchVoiceIntent(res('navigate', { destination: 'go to marketplace' })).navigatedTo)
      .toBe('/mini-apps/marketplace');
  });
});

describe('voice destinations — ambiguous single words', () => {
  it('resolves when spoken alone', () => {
    expect(dispatchVoiceIntent(res('navigate', { destination: 'you' })).navigatedTo).toBe('/(tabs)/you');
    expect(dispatchVoiceIntent(res('navigate', { destination: 'me' })).navigatedTo).toBe('/(tabs)/you');
  });

  it('is ignored inside a sentence', () => {
    for (const phrase of ['can you explain this', 'let me postpone it', 'tell me a story about ai']) {
      expect(dispatchVoiceIntent(res('navigate', { destination: phrase })).handled,
        `"${phrase}" should not navigate`).toBe(false);
    }
  });
});

/**
 * The app's central promise is that anything you can tap, you can say. That is
 * only true if it is checked, so this fails the build when a screen ships
 * without a voice phrase — the same way the mini-app test above already does.
 *
 * Exclusions are listed one by one with a reason, so widening them is a visible
 * decision rather than a quiet regression.
 */
describe('voice reaches every screen', () => {
  it('has a phrase for each core screen', async () => {
    const { readdirSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { DESTINATIONS } = await import('./dispatch');
    const { MINI_APP_CATALOG } = await import('../mini-apps/miniAppCatalog');

    const walk = (dir: string, base = ''): string[] =>
      readdirSync(join(process.cwd(), dir)).flatMap((f) => {
        const abs = join(process.cwd(), dir, f);
        if (statSync(abs).isDirectory()) return walk(join(dir, f), `${base}/${f}`);
        if (!f.endsWith('.tsx')) return [];
        const n = f.replace(/\.tsx$/, '');
        if (['_layout', '+html', '+not-found', 'index'].includes(n)) return [];
        return [`${base}/${n}`];
      });

    const reachable = new Set<string>([
      ...Object.values(DESTINATIONS),
      ...MINI_APP_CATALOG.map(a => String(a.route)),
      // Screens with a dedicated intent rather than a destination phrase.
      '/daily-question', '/create-post', '/voice',
    ]);

    const excluded = (r: string) =>
      // Entity screens: reached by naming a person or a post, not by a fixed
      // phrase. Covered by post_action/pickPerson, tracked separately.
      /\[/.test(r)
      // Pre-login: there is no voice session before sign-in.
      || r.startsWith('/auth/')
      // The OS share target. Entered from another app, never from inside Echo.
      || r === '/share-intent';

    const missing = walk('app').filter(r => !excluded(r) && !reachable.has(r)).sort();

    expect(missing, `screens with no way to reach them by voice: ${missing.join(', ')}`).toEqual([]);
  });
});

/**
 * Dictation coverage, enforced the same way navigation coverage is.
 *
 * The app's claim is that you say a thought instead of typing it. Forty-one
 * screens had a text input and voice could type into none of them, and nothing
 * anywhere said so. `multiline` is the signal: a single-line box is a search
 * field or a name, a multiline one is somewhere a person writes.
 */
describe('voice reaches every composer', () => {
  it('every long-form field accepts dictation', async () => {
    const { readdirSync, statSync, readFileSync } = await import('node:fs');
    const { join } = await import('node:path');

    const walk = (dir: string, base = ''): string[] =>
      readdirSync(join(process.cwd(), dir)).flatMap((f) => {
        const abs = join(process.cwd(), dir, f);
        if (statSync(abs).isDirectory()) return walk(join(dir, f), `${base}/${f}`);
        return f.endsWith('.tsx') ? [`${base}/${f}`] : [];
      });

    // Each exclusion states why, so widening the list is a decision someone has
    // to write down rather than something that quietly happens.
    const excluded: Record<string, string> = {
      '/mini-apps/json-formatter.tsx': 'the field holds JSON — dictating punctuation-heavy syntax is not a feature',
      '/mini-apps/notes.tsx': 'already voice-writable through open_mini_app action=add',
      '/mini-apps/tasks.tsx': 'already voice-writable through open_mini_app action=add',
      '/mini-apps/habits.tsx': 'already voice-writable through open_mini_app action=add',
      '/mini-apps/learn.tsx': 'already voice-writable through open_mini_app action=add',
      '/share.tsx': 'two comparable long-form fields, so dictation has no single target',
    };

    const missing = walk('app')
      .filter((rel) => {
        const src = readFileSync(join(process.cwd(), 'app', rel), 'utf8');
        return /multiline/.test(src) && !/composeText/.test(src);
      })
      .filter((rel) => !(rel in excluded))
      .sort();

    expect(missing, `long-form fields voice cannot dictate into: ${missing.join(', ')}`).toEqual([]);
  });
});
