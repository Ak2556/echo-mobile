import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Guards for the things that made a feed scroll expensive (profiled on a 2-core emulator).
 * Each is a pattern that is invisible in a screenshot and costs real frames, so a source
 * check is the cheapest way to keep it from coming back.
 */
const read = (p: string) => readFileSync(p, 'utf8');

describe('no whole-store subscriptions in list items and the Home screen', () => {
  // `useAppStore()` with no selector subscribes the component to the entire store, so any
  // write anywhere re-renders it. In a feed that is every card on screen at once: under a
  // store-write storm the JS thread was busy 5.9 s of 12 s with it, 1.4 s without.
  const files = [
    'components/feed/FeedCard.tsx',
    'components/feed/CommentCard.tsx',
    'components/feed/StoryCircles.tsx',
    'components/ai/MessageBubble.tsx',
    'app/(tabs)/home.tsx',
  ];
  it.each(files)('%s selects the values it needs', file => {
    // Code only: the comments that explain this fix mention `useAppStore()` by name.
    const offenders = read(file).split('\n')
      .filter(line => !line.trim().startsWith('//') && /useAppStore\(\s*\)/.test(line));
    expect(offenders, `${file} subscribes to the whole store`).toEqual([]);
  });
});

describe('FeedCard', () => {
  const source = read('components/feed/FeedCard.tsx');

  it('defines ActionButton at module level, not inside the render', () => {
    // A component defined during a render is a new type every render, so React rebuilt all
    // six buttons (pressable, glass chip, SVG icon) each time the card re-rendered.
    expect(source).toMatch(/^function ActionButton\(/m);
    expect(source).not.toMatch(/^\s+const ActionButton\s*=/m);
  });
});

describe('useTheme', () => {
  const source = read('lib/ui/theme.ts');

  it('reads the store in one shallow-compared slice and memoises the result', () => {
    expect(source).toMatch(/useAppStore\(useShallow\(selectThemeInputs\)\)/);
    expect(source).toMatch(/useMemo\(\(\) => buildTheme\(/);
  });

  it('does not subscribe every caller to presence', () => {
    // 190 files call useTheme; subscribing them all to presence re-rendered most of the app
    // on every online-status change. Screens that show online dots call usePresenceUpdates().
    const body = source.slice(source.indexOf('function buildTheme'));
    expect(body).not.toMatch(/usePresenceStore\(\s*s\s*=>/);
  });
});

describe('useFollow', () => {
  const source = read('hooks/queries/useFollow.ts');

  it('builds its Sets when the lists change, not on every render', () => {
    expect(source).toMatch(/const following = useMemo\(/);
    expect(source).toMatch(/const requested = useMemo\(/);
  });
});
