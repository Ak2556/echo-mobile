import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// iOS sim, 2026-11-29: tapping a feed tab in the pinned rail swapped the list
// back to its top without a scroll event, so the pinned copy of the rail stayed
// on screen over the greeting.
const src = readFileSync('app/(tabs)/home.tsx', 'utf8');

describe('Home pinned feed rail', () => {
  it('unpins and returns to the top whenever the feed tab changes', () => {
    const effect = src.slice(src.indexOf('const firstScopeRef = useRef(true);'), src.indexOf('}, [feedScope, scrollY]);'));
    expect(effect).toMatch(/scrollToOffset\?\.\(\{ offset: 0, animated: false \}\)/);
    expect(effect).toMatch(/railPinnedRef\.current = false;\s*setRailPinned\(false\);/);
  });
});
