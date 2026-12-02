/**
 * When the tab pill gets smaller. Pure, so the thresholds are tested rather than felt.
 *
 * The pill gets a little smaller while a feed is being read downward, and returns to full size
 * when the person turns round to look for something. Both take some distance, so a thumb that
 * jitters at the end of a flick does not make it flicker, and returning takes less than
 * shrinking does: wanting the full bar is more urgent than not noticing it.
 */

/** Scrolled this far down, in one run, and the pill shrinks. */
export const COLLAPSE_AFTER = 36;
/** Scrolled this far back up, in one run, and it returns to full size. */
export const EXPAND_AFTER = 14;
/** Within this of the top (or above it, while the list rubber-bands) the pill is always full size. */
export const TOP_ZONE = 48;
/** It does not shrink until the feed has left the top by this much. */
export const COLLAPSE_FROM = 96;

export interface ScrollTrack {
  collapsed: boolean;
  lastY: number;
  /** Where the current run of scrolling in one direction began. */
  anchorY: number;
  dir: -1 | 0 | 1;
}

export const START_TRACK: ScrollTrack = { collapsed: false, lastY: 0, anchorY: 0, dir: 0 };

/** The track after the list reports its vertical offset `y`. */
export function trackScroll(prev: ScrollTrack, y: number): ScrollTrack {
  if (!Number.isFinite(y)) return prev;

  if (y <= TOP_ZONE) return { collapsed: false, lastY: y, anchorY: y, dir: 0 };

  const delta = y - prev.lastY;
  if (delta === 0) return prev;

  const dir: 1 | -1 = delta > 0 ? 1 : -1;
  // Turning round starts a new run, from where it turned.
  const anchorY = dir === prev.dir ? prev.anchorY : prev.lastY;

  let collapsed = prev.collapsed;
  if (dir === 1 && y - anchorY >= COLLAPSE_AFTER && y >= COLLAPSE_FROM) collapsed = true;
  if (dir === -1 && anchorY - y >= EXPAND_AFTER) collapsed = false;

  return { collapsed, lastY: y, anchorY, dir };
}
