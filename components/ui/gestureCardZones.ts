/**
 * Where on a card a long press must not begin, kept away from the component so
 * the rule can be tested without a touch screen.
 *
 * A card's own long press (share the post) is a native gesture and starts after
 * 320 ms. A button inside the card that has a long press of its own, such as the
 * heart on your own post (who liked it) or the repost button (quote or undo),
 * waits React Native's default 500 ms, so the card always won and the button's
 * long press never ran. The card now steps aside for touches that begin inside
 * the band the buttons live in.
 */

export interface Band {
  /** Top of the band, in the same coordinate space as the touch (window points). */
  pageY: number;
  height: number;
}

/** True when a touch at `touchY` falls inside `band`. A missing band is outside. */
export function touchInBand(touchY: number, band: Band | null | undefined): boolean {
  'worklet';
  if (!band) return false;
  return touchY >= band.pageY && touchY <= band.pageY + band.height;
}
