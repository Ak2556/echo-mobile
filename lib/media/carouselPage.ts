/**
 * A post with two or more photos is a row of pages you swipe through; one photo
 * keeps its own frame. The count that decides it lives here so MediaGrid, which
 * draws the pages, and FeedCard, which has to stop its own swipe gesture from
 * fighting the scroll, can never disagree.
 */
export const PHOTO_CAROUSEL_MIN = 2;

export function isPhotoCarousel(count: number): boolean {
  return count >= PHOTO_CAROUSEL_MIN;
}

/**
 * Whether a page of a photo carousel is worth downloading right now: the one on screen
 * and the one on each side of it.
 *
 * Every page used to start downloading the moment its card mounted, so a post of six
 * photos began six downloads at once. They share one connection, so the photo the
 * person was looking at waited for the rest: on an emulator throttled to 4 Mbps with
 * 100 ms of delay, the top photo of the feed took 9.8 s to arrive with about a dozen
 * others loading beside it. The neighbours are loaded because the next swipe goes to
 * one of them.
 */
export function shouldLoadPage(index: number, page: number, count: number, reach = 1): boolean {
  if (!(count > 0)) return false;
  const current = Number.isFinite(page) ? Math.min(count - 1, Math.max(0, page)) : 0;
  return Math.abs(index - current) <= reach;
}

/**
 * Which page a horizontal scroll came to rest on. Clamped, because the list can
 * rest past either end while it rubber-bands, and 0 until the width is known so
 * the counter never shows a page that does not exist.
 */
export function pageIndexFromOffset(offsetX: number, pageWidth: number, count: number): number {
  if (!(pageWidth > 0) || !(count > 0) || !Number.isFinite(offsetX)) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(offsetX / pageWidth)));
}
