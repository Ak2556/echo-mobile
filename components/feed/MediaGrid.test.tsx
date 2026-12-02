import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

/**
 * The loading props, not the layout.
 *
 * MediaGrid had six separate <Image> call sites, each passing `contentFit` and
 * `cachePolicy` and nothing else. Three consequences, none of which show up in
 * a screenshot or a snapshot:
 *
 *   - no `recyclingKey`, so a recycled row keeps the previous post's photo on
 *     screen until the new one decodes. In a fast scroll that reads as the feed
 *     showing the wrong image, which is worse than showing none.
 *   - no `transition`, so an image pops in against grey rather than fading.
 *   - no `placeholder`, so that grey is all there is while it loads. On the
 *     connections this app is launching into, that is most of the time.
 *
 * Six call sites is also why this regressed: a prop added to one is not added
 * to the others. The component now renders a single GridImage, so the props are
 * declared once, and these tests assert every layout goes through it.
 */

vi.mock('../../lib/ui/theme', () => ({
  useTheme: () => ({ radius: { md: 12, card: 16 } }),
}));

vi.mock('../ui/ZoomableImageViewer', () => ({
  ZoomableImageViewer: () => null,
}));

vi.mock('phosphor-react-native', () => ({
  MagnifyingGlassPlus: () => null,
}));

// The real tile takes a frame from the clip and needs native modules. What matters
// here is that a video page is a tile, whose frame is only asked for on the page on show.
vi.mock('./VideoTile', async () => {
  const React = await import('react');
  return {
    VideoTile: (p: { uri: string; posterEnabled?: boolean }) =>
      React.createElement('div', { 'data-video-tile': p.uri, 'data-poster-enabled': String(p.posterEnabled) }),
  };
});

import { MediaGrid, isTabletPortrait } from './MediaGrid';
import { MEDIA_FADE_MS, mediaPlaceholderTint } from './mediaPlaceholder';
import { PHOTO_CROP_POSITION } from '../../lib/media/mediaFrame';

const uris = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.invalid/p${i}.jpg`);

function imagesIn(container: HTMLElement) {
  return Array.from(container.querySelectorAll('[data-image-source]'));
}

describe('MediaGrid image loading', () => {
  // Every count, because the props used to be duplicated per layout branch and
  // that is exactly how one of them drifts. A post is now one frame for a single
  // photo and a swipeable row of pages for two or more, each page through the
  // same GridImage.
  it.each([1, 2, 3, 4, 5, 6])('renders %i image(s) with the full loading prop set', n => {
    const { container } = render(<MediaGrid uris={uris(n)} />);
    const imgs = imagesIn(container);

    // A single photo loads. Of a carousel, the page in view and the next one do; the others
    // wait as tints (see shouldLoadPage), so there is one dot for each photo but not one download.
    expect(imgs.length).toBe(Math.min(n, 2));

    for (const img of imgs) {
      const src = img.getAttribute('data-image-source')!;
      expect(src).toMatch(/^https:\/\/cdn\.invalid\//);

      // Keyed to the image itself: this is what stops a recycled cell showing
      // the row before it.
      expect(img.getAttribute('data-recycling-key'), `recyclingKey for ${src}`).toBe(src);

      // A fade, not a pop.
      const t = Number(img.getAttribute('data-transition'));
      expect(t, `transition for ${src}`).toBe(MEDIA_FADE_MS);

      // Unchanged from before; asserted so the rewrite cannot drop it.
      expect(img.getAttribute('data-cache-policy')).toBe('memory-disk');
      expect(img.getAttribute('data-content-fit')).toBe('cover');
    }
  });

  it('gives each image its own recycling key', () => {
    const { container } = render(<MediaGrid uris={uris(4)} />);
    const keys = imagesIn(container).map(i => i.getAttribute('data-recycling-key'));
    expect(keys.length).toBe(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('shows every photo of a long post as a page, with no +N overlay', () => {
    const { container } = render(<MediaGrid uris={uris(7)} />);
    expect(container.querySelectorAll('[data-testid="photo-dot"]').length).toBe(7);
    expect(container.textContent).not.toMatch(/\+\d/);
  });

  // On an emulator throttled to 4 Mbps, the top photo of the feed took 9.8 s to arrive because every
  // page of every carousel was downloading beside it. A page downloads when it is in view or next to it.
  it('downloads only the page in view and the next, not every photo of the post', () => {
    const { container } = render(<MediaGrid uris={uris(6)} />);
    const sources = imagesIn(container).map(i => i.getAttribute('data-image-source'));
    expect(sources).toEqual(['https://cdn.invalid/p0.jpg', 'https://cdn.invalid/p1.jpg']);
  });

  it('puts the page in view ahead of its neighbour in the download queue', () => {
    const { container } = render(<MediaGrid uris={uris(3)} />);
    const [inView, next] = imagesIn(container);
    expect(inView.getAttribute('data-priority')).toBe('high');
    expect(next.getAttribute('data-priority')).toBe('low');
  });

  it('moves the window along as the post is swiped', () => {
    // jsdom lays nothing out, so the window is 0 wide and so is a page until it is given a width.
    const PAGE = 400;
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: PAGE });
    window.dispatchEvent(new Event('resize'));

    const { container } = render(<MediaGrid uris={uris(6)} />);
    const scroller = container.querySelector('[data-testid="photo-carousel"]') as HTMLElement;
    fireEvent.scroll(scroller, { target: { scrollLeft: 3 * PAGE } });
    const sources = imagesIn(container).map(i => i.getAttribute('data-image-source'));
    expect(sources).toEqual(['https://cdn.invalid/p2.jpg', 'https://cdn.invalid/p3.jpg', 'https://cdn.invalid/p4.jpg']);
    const inView = imagesIn(container).find(i => i.getAttribute('data-image-source')!.endsWith('p3.jpg'))!;
    expect(inView.getAttribute('data-priority')).toBe('high');
  });

  it('tells you where you are in a post with several photos', () => {
    const { container } = render(<MediaGrid uris={uris(4)} />);
    expect(container.textContent).toContain('1/4');
    // One dot per photo.
    expect(container.querySelectorAll('[data-testid="photo-dot"]').length).toBe(4);
  });

  it('shows no counter or dots for a single photo', () => {
    const { container } = render(<MediaGrid uris={uris(1)} />);
    expect(container.textContent).not.toContain('1/1');
    expect(container.querySelectorAll('[data-testid="photo-dot"]').length).toBe(0);
  });

  describe('a post that mixes photos and a video', () => {
    const photosOnly = uris(2);
    const clip = 'https://cdn.invalid/clip.mp4';
    const items = [
      { kind: 'photo' as const, uri: photosOnly[0] },
      { kind: 'video' as const, uri: clip },
      { kind: 'photo' as const, uri: photosOnly[1] },
    ];

    it('counts the video as a page', () => {
      const { container } = render(<MediaGrid uris={photosOnly} items={items} />);
      expect(container.textContent).toContain('1/3');
      expect(container.querySelectorAll('[data-testid="photo-dot"]').length).toBe(3);
    });

    it('shows the video as a tile, never a player', () => {
      const { container } = render(<MediaGrid uris={photosOnly} items={items} />);
      const tile = container.querySelector('[data-video-tile]');
      expect(tile?.getAttribute('data-video-tile')).toBe(clip);
    });

    it("holds back the tile's frame until its page is the one on show", () => {
      // Page 0 is on show and the video is page 1, so no frame is taken yet.
      const { container } = render(<MediaGrid uris={photosOnly} items={items} />);
      expect(container.querySelector('[data-video-tile]')?.getAttribute('data-poster-enabled')).toBe('false');
    });

    it('loads the photo in view with the full prop set; the video is no image', () => {
      const { container } = render(<MediaGrid uris={photosOnly} items={items} />);
      const imgs = imagesIn(container);
      // Page 0 is in view and page 1 is the video, so the second photo (page 2) is out of reach: a tint.
      expect(imgs.map(i => i.getAttribute('data-image-source'))).toEqual([photosOnly[0]]);
      expect(imgs.map(i => i.getAttribute('data-recycling-key'))).toEqual([photosOnly[0]]);
    });
  });

  // expo-image puts a percentage `top` at that share of the free space,
  // container minus content. A carousel page whose photo is a different shape
  // from the first one's frame has free space of either sign, and the upper-third
  // bias pushed such a page down, leaving a band of placeholder tint along its top
  // (iPhone, 2026-12-02). A single photo takes its own shape, so it keeps the bias.
  it('crops carousel pages from the centre, so no page is pushed off its frame', () => {
    const { container } = render(<MediaGrid uris={uris(4)} />);
    expect(imagesIn(container).length).toBeGreaterThan(0);
    for (const img of imagesIn(container)) {
      expect(img.getAttribute('data-content-position')).toBeNull();
    }
  });

  it('keeps the upper-third crop for a single photo', () => {
    const { container } = render(<MediaGrid uris={uris(1)} />);
    expect(imagesIn(container)[0].getAttribute('data-content-position')).toBe(JSON.stringify(PHOTO_CROP_POSITION));
  });

  it('scrolls sideways rather than laying photos out as a fixed collage', () => {
    const { container } = render(<MediaGrid uris={uris(3)} />);
    const scroller = container.querySelector('[data-testid="photo-carousel"]') as HTMLElement | null;
    expect(scroller).not.toBeNull();
    // react-native-web renders a horizontal ScrollView with overflow-x scrolling.
    expect(getComputedStyle(scroller!).overflowX).toBe('auto');
  });

  it('gives each image a stable tint to load against', () => {
    // Stable across calls, so a recycled tile does not flicker a new colour,
    // and varied across a grid so four tiles are not one flat block.
    const a = mediaPlaceholderTint('https://cdn.invalid/p0.jpg');
    expect(mediaPlaceholderTint('https://cdn.invalid/p0.jpg')).toBe(a);
    const spread = new Set(uris(8).map(mediaPlaceholderTint));
    expect(spread.size).toBeGreaterThan(1);
    // An empty uri must still yield a colour rather than undefined.
    expect(mediaPlaceholderTint('')).toBeTruthy();
  });

  it('renders nothing for an empty list rather than an empty frame', () => {
    const { container } = render(<MediaGrid uris={[]} />);
    expect(imagesIn(container).length).toBe(0);
  });
});

describe('isTabletPortrait', () => {
  it('is true for an iPad held upright, false for landscape and phones', () => {
    expect(isTabletPortrait(820, 1180)).toBe(true);
    expect(isTabletPortrait(1180, 820)).toBe(false);
    expect(isTabletPortrait(390, 844)).toBe(false);
  });
});
