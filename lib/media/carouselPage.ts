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
 * Which page a horizontal scroll came to rest on. Clamped, because the list can
 * rest past either end while it rubber-bands, and 0 until the width is known so
 * the counter never shows a page that does not exist.
 */
export function pageIndexFromOffset(offsetX: number, pageWidth: number, count: number): number {
  if (!(pageWidth > 0) || !(count > 0) || !Number.isFinite(offsetX)) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(offsetX / pageWidth)));
}
