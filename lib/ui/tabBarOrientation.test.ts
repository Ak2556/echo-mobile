import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { usesVerticalTabBar } from './tabBarOrientation';

const read = (p: string) => readFileSync(join(__dirname, '..', '..', p), 'utf8');

// Window sizes in points, as useWindowDimensions reports them: [width, height, vertical?]
const SIZES = {
  'iPad mini portrait': [744, 1133, false],
  'iPad mini landscape': [1133, 744, true],
  'iPad Air 11 portrait': [820, 1180, false],
  'iPad Air 11 landscape': [1180, 820, true],
  'iPad Pro 13 portrait': [1032, 1376, false],
  'iPad Pro 13 landscape': [1376, 1032, true],
  // The Air's "More Space" display, which is what the owner's iPad reports.
  'iPad Air 11 More Space landscape': [1373, 954, true],
  // Split View / Slide Over / Stage Manager windows: too small to be an iPad, keep it lying down.
  'Air 11 landscape, half split': [590, 820, false],
  'Air 11 landscape, Slide Over': [320, 820, false],
  'Pro 13 landscape, two-thirds split': [904, 1032, false],
  'Stage Manager window 1000x700': [1000, 700, false],
  // Phones in either orientation never stand it up.
  'iPhone 17 Pro Max portrait': [440, 956, false],
  'iPhone 17 Pro Max landscape': [956, 440, false],
} as const;

describe('which way the tab pill lies', () => {
  for (const [name, [w, h, vertical]] of Object.entries(SIZES)) {
    it(`${name} (${w}x${h}) -> ${vertical ? 'vertical' : 'horizontal'}`, () => {
      expect(usesVerticalTabBar(w, h, false)).toBe(vertical);
    });
  }

  it('desktop web keeps its own sidebar', () => {
    expect(usesVerticalTabBar(1440, 900, true)).toBe(false);
  });
});

describe('the standing pill is the phone pill, rotated', () => {
  const layout = read('app/(tabs)/_layout.tsx');
  const responsive = read('lib/ui/responsive.ts');

  it('uses the same pill component and styling, switched by one flag', () => {
    expect(layout).toMatch(/const vertical = layout\.navigationKind === 'tablet-rail';/);
    // One pill: the same glass, rim, bubble and ember dot render in both directions.
    expect(layout.match(/function FloatingTabBar/g)).toHaveLength(1);
    expect(layout).toMatch(/flexDirection: vertical \? 'column' : 'row'/);
    expect(layout).toMatch(/\.\.\.\(vertical \? \{ width: pillHeight, paddingVertical: 6 \} : \{ height: pillHeight, paddingHorizontal: 6 \}\)/);
  });

  it('stands centred down the left edge, inside the safe area, where tabRailMetrics says', () => {
    expect(layout).toMatch(/top: 0, bottom: 0, left: tabRailMetrics\(insets\.left, insets\.bottom\)\.railLeft, zIndex: 100, justifyContent: 'center'/);
    expect(responsive).toMatch(/const railLeft = 16 \+ insetLeft;/);
  });

  it('lying down is exactly as before: bottom edge, capped width', () => {
    expect(layout).toMatch(/bottom: pillBottom, zIndex: 100, alignItems: 'center'/);
    expect(layout).toMatch(/maxWidth: isTabletTabs \? 520 : layout\.contentMaxWidth/);
  });

  it('with nothing along the bottom, content stops at the home-indicator inset instead of 110pt up', () => {
    expect(responsive).toMatch(/verticalTabBar\s*\?\s*24 \+ \(insets\.bottom \|\| 0\)/);
    expect(responsive).toMatch(/verticalTabBar\s*\?\s*12 \+ \(insets\.bottom \|\| 0\)/);
  });
});
