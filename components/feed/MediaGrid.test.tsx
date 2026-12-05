import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { PHOTO_RETRY_DELAYS_MS } from '../../lib/media/photoRetry';
import { imageStub } from '../../test/stubs/expo-image';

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
  ArrowClockwise: () => null,
  ImageSquare: () => null,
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
      // The whole photo, never cut to the frame (contain, not cover).
      expect(img.getAttribute('data-content-fit')).toBe('contain');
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

  // Photos show in the shape they were uploaded. `cover` cut a carousel page to the first photo's
  // frame and a 9:16 or panoramic shot to the clamp; `contain` keeps all of it. A position would
  // also be wrong now: expo-image puts a percentage `top` at that share of the free space, which for
  // a photo sitting inside its frame pushes it off-centre, so none is passed.
  it('never crops a photo: every page and a single photo are fitted whole, centred', () => {
    for (const n of [1, 4]) {
      const { container, unmount } = render(<MediaGrid uris={uris(n)} />);
      expect(imagesIn(container).length).toBeGreaterThan(0);
      for (const img of imagesIn(container)) {
        expect(img.getAttribute('data-content-fit')).toBe('contain');
        expect(img.getAttribute('data-content-position')).toBeNull();
      }
      unmount();
    }
  });

  it('draws what a photo does not cover in black once it is in, and the tint while it loads', () => {
    const [first] = uris(2);
    const { container } = render(<MediaGrid uris={uris(2)} />);
    const img = () => imagesIn(container).find(i => i.getAttribute('data-image-source') === first) as HTMLElement;
    const tint = getComputedStyle(img()).backgroundColor;
    expect(tint).not.toBe('rgb(0, 0, 0)');
    // A tall 9:16 shot is 0.5625; the frame stops at 3:4, so the photo sits inside it with black sides.
    act(() => imageStub.load(first, 1080, 1920));
    expect(getComputedStyle(img()).backgroundColor).toBe('rgb(0, 0, 0)');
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

/**
 * A photo whose download fails. expo-image asks once; on a failure its view keeps the tint and nothing
 * else happens, so a post whose photo hit one bad second stayed a flat block ("some posts load and some
 * do not", owner's phone, 2026-12-02). The stub makes the image fail and load as the native view would.
 */
describe('a photo that fails to download', () => {
  const photo = 'https://cdn.invalid/failing.jpg';
  const [first, second, third, fourth] = PHOTO_RETRY_DELAYS_MS;

  beforeEach(() => { vi.useFakeTimers(); imageStub.reset(); onlineManager.setOnline(true); });
  afterEach(() => { vi.useRealTimers(); onlineManager.setOnline(true); });

  const fail = (uri = photo) => act(() => { imageStub.fail(uri); });
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('is asked for again after a short wait, as a new request', () => {
    render(<MediaGrid uris={[photo]} />);
    expect(imageStub.mountCount(photo)).toBe(1);

    fail();
    wait(first - 1);
    expect(imageStub.mountCount(photo)).toBe(1); // not before the wait
    wait(1);
    // A second mount, not the same view given the same source, which would not ask again.
    expect(imageStub.mountCount(photo)).toBe(2);
    expect(imageStub.mounted(photo).length).toBe(1);
  });

  it('waits longer each time, then stops asking', () => {
    const { container } = render(<MediaGrid uris={[photo]} />);
    for (const [i, delay] of [first, second, third, fourth].entries()) {
      fail();
      wait(delay - 1);
      expect(imageStub.mountCount(photo), `still waiting after failure ${i + 1}`).toBe(i + 1);
      wait(1);
      expect(imageStub.mountCount(photo)).toBe(i + 2);
    }
    // The fifth failure has no retry left: the tint is replaced by a tile that says so, with no image mounted.
    fail();
    wait(60_000);
    expect(imageStub.mountCount(photo)).toBe(5);
    expect(container.textContent).toContain("Couldn't load photo");
    expect(imageStub.mounted(photo).length).toBe(0);
  });

  it('counts several error reports of one failure as one', () => {
    render(<MediaGrid uris={[photo]} />);
    fail(); fail(); fail();
    wait(first);
    expect(imageStub.mountCount(photo)).toBe(2);
    // Counted three times, the next wait would be the third (or the tile would already have given up).
    fail();
    wait(second - 1);
    expect(imageStub.mountCount(photo)).toBe(2);
    wait(1);
    expect(imageStub.mountCount(photo)).toBe(3);
  });

  it('shows the photo again, and starts its waits over, once it loads', () => {
    render(<MediaGrid uris={[photo]} />);
    fail(); wait(first);          // second mount
    fail(); wait(second);         // third mount
    act(() => { imageStub.load(photo); });
    fail();
    wait(first - 1);
    expect(imageStub.mountCount(photo)).toBe(3);
    wait(1);
    expect(imageStub.mountCount(photo)).toBe(4); // the short wait again, not the third
  });

  it('is asked for again by a tap on the tile that gave up', () => {
    const { container, getByText } = render(<MediaGrid uris={[photo]} />);
    for (const delay of [first, second, third, fourth]) { fail(); wait(delay); }
    fail();
    expect(container.textContent).toContain('Tap to try again');
    const before = imageStub.mountCount(photo);

    fireEvent.click(getByText("Couldn't load photo"));
    expect(imageStub.mountCount(photo)).toBe(before + 1);
    expect(container.textContent).not.toContain("Couldn't load photo");
    // And it gets its quiet retries back.
    fail();
    wait(first);
    expect(imageStub.mountCount(photo)).toBe(before + 2);
  });

  it('is asked for again, without a tap, when the phone comes back online', () => {
    const { container } = render(<MediaGrid uris={[photo]} />);
    for (const delay of [first, second, third, fourth]) { fail(); wait(delay); }
    onlineManager.setOnline(false);
    fail();
    expect(container.textContent).toContain("Couldn't load photo");
    const before = imageStub.mountCount(photo);

    act(() => { onlineManager.setOnline(true); });
    expect(imageStub.mountCount(photo)).toBe(before + 1);
    expect(container.textContent).not.toContain("Couldn't load photo");
  });

  it('does not carry a failure over to the next photo when the cell is recycled', () => {
    // FlashList hands the same MediaGrid another post. A retry waiting for the old photo must not fire
    // for the new one, and the new one starts with all its retries.
    const other = 'https://cdn.invalid/other.jpg';
    const { rerender } = render(<MediaGrid uris={[photo]} />);
    fail(); // a retry is now waiting for `photo`
    rerender(<MediaGrid uris={[other]} />);
    // The new photo fails straight away. Its retry must not be held up behind the old one's wait, which
    // would leave it a blank tile for good.
    fail(other);
    wait(first - 1);
    expect(imageStub.mountCount(other)).toBe(0); // the recycled view was handed a source: not a new mount
    wait(1);
    expect(imageStub.mountCount(other)).toBe(1); // its own short wait, then its retry
    wait(60_000);
    expect(imageStub.mountCount(photo)).toBe(1); // the old photo was never asked for again
  });

  it('does not ask again for a photo whose post has gone', () => {
    const { unmount } = render(<MediaGrid uris={[photo]} />);
    fail();
    unmount();
    wait(60_000);
    expect(imageStub.mountCount(photo)).toBe(1);
  });

  it('retries the pages of a swipeable post the same way', () => {
    const pages = [photo, 'https://cdn.invalid/page2.jpg'];
    render(<MediaGrid uris={pages} />);
    fail(pages[1]);
    wait(first);
    expect(imageStub.mountCount(pages[1])).toBe(2);
    expect(imageStub.mountCount(pages[0])).toBe(1); // the page that loaded is left alone
  });
});
