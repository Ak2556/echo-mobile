import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

// On iPad (native, so never isDesktop) the feed used the full window width and
// every card stretched edge to edge. contentMaxWidth is the window on phone and
// the capped reading column on tablet.
describe('tablet feed width', () => {
  it('watch: on an iPad in landscape each page is a 9:16 column, applied to the card', () => {
    // The old cap (feedMaxWidth) was computed and never applied, so a 9:16 clip filled
    // the whole landscape window and `cover` blew it up ~1.9x (iPad Air, 2026-12-03).
    const src = read('app/(tabs)/watch.tsx');
    expect(src).toMatch(/const columnWidth = reverbColumnWidth\(layout\.width, pageHeight, layout\.verticalTabBar\);/);
    expect(src).toMatch(/<View style=\{\{ height: pageHeight, width: columnWidth \?\? '100%' \}\}>\s*<FlowCard/);
    expect(src).toMatch(/extraData=\{columnWidth\}/);
    // With the pill standing on the left there is nothing along the bottom to clear, and the
    // full page height is what keeps the column 9:16.
    expect(src).toMatch(/clearTabBar=\{layout\.navigationKind !== 'desktop-sidebar' && !layout\.verticalTabBar\}/);
  });

  it('home is one capped column in portrait and two columns in tablet landscape', () => {
    const src = read('app/(tabs)/home.tsx');
    expect(src).toMatch(/const useMasonry = layout\.isDesktop \|\| tabletLandscape;/);
    expect(src).toMatch(/const feedMaxWidth = useMasonry \? layout\.wideMaxWidth : layout\.contentMaxWidth;/);
    expect(src).not.toMatch(/feedMaxWidth = [^;]*layout\.width/);
  });

  it('off phone, the compact card divider is inset to the content edge', () => {
    const src = read('components/feed/FeedCard.tsx');
    expect(src).toMatch(/marginHorizontal: layout\.isPhone \? 0 : cardMargin/);
    expect(src).toMatch(/compactFeed \? \(layout\.isPhone \? cardMargin : 0\) : 18/);
  });

  it('the tab bar row is capped and centred', () => {
    // The floating pill: capped at the content width (520 on tablet) and centred.
    const src = read('app/(tabs)/_layout.tsx');
    expect(src).toMatch(/maxWidth: isTabletTabs \? 520 : layout\.contentMaxWidth/);
    expect(src).toMatch(/zIndex: 100, alignItems: 'center'/);
  });
});
