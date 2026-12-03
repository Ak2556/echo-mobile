import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The pill is native views and a shared animation value, so a unit test cannot watch it change size.
 * These read the source for the wiring that is easy to break and invisible until a person is on the
 * device: what drives it, what restores it, and where it stays put. The thresholds are in
 * lib/ui/tabBarScroll.test.ts.
 */
const read = (p: string) => readFileSync(p, 'utf8');
const layout = read('app/(tabs)/_layout.tsx');

describe('the tab pill', () => {
  it('is only a little smaller, scaled from the one shared value', () => {
    const scale = layout.match(/const PILL_SHRUNK_SCALE = ([0-9.]+)/);
    expect(scale).not.toBeNull();
    // "A minor shrink" (owner, 2026-12-02): every tab stays on it and stays tappable.
    expect(Number(scale![1])).toBeGreaterThanOrEqual(0.85);
    expect(Number(scale![1])).toBeLessThan(1);
    expect(layout).toMatch(/const shrinkProgress = tabBarCollapse\(\)/);
    expect(layout).toMatch(/interpolate\(shrinkProgress\.value, \[0, 1\], \[1, PILL_SHRUNK_SCALE\]\)/);
  });

  it('shrinks toward the edge it hangs from rather than floating away: bottom lying down, left standing up', () => {
    expect(layout).toMatch(/transformOrigin: vertical \? '0% 50%' : '50% 100%'/);
  });

  it('keeps every tab on it: nothing is hidden, clipped or faded', () => {
    expect(layout).not.toMatch(/FadeWhenCollapsed|COMPACT_PILL_WIDTH/);
  });

  it('returns to full size when the tab changes', () => {
    expect(layout).toMatch(/useEffect\(\(\) => \{ setTabBarCollapsed\(false\); \}, \[state\.index\]\)/);
  });

  it('stays full size under reduced motion and with a screen reader, and on no tab otherwise', () => {
    // "It should shrink on all pages" (owner, 2026-12-02): the video tab used to be left out.
    expect(layout).toMatch(/const collapseEnabled = !reduceAnimations && !screenReaderEnabled;/);
    expect(layout).not.toMatch(/\?\.name !== 'watch'/);
  });
});

describe('the screens that move it', () => {
  it.each([
    ['app/(tabs)/home.tsx', /onTabBarScroll\(y\)/],
    ['app/(tabs)/apps.tsx', /onTabBarScroll\(event\.nativeEvent\.contentOffset\.y\)/],
    ['app/(tabs)/explore.tsx', /onScroll=\{onListScroll\}/],
    ['app/(tabs)/you.tsx', /onScroll=\{onListScroll\}/],
    ['app/(tabs)/chat.tsx', /onScroll=\{onListScroll\}/],
    ['app/(tabs)/notifications.tsx', /onScroll=\{onListScroll\}/],
    ['app/(tabs)/watch.tsx', /onScroll=\{onListScroll\}/],
  ])('%s reports its scroll offset', (file, pattern) => {
    const source = read(file);
    expect(source).toContain("lib/ui/tabBarCollapse'");
    expect(source).toMatch(pattern);
  });
});
