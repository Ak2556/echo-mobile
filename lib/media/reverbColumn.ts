/**
 * How wide one Reverb page is.
 *
 * Reverb draws each clip with `contentFit: cover` across the whole page. On a phone
 * the page is close to the clip's own 9:16 shape, so cover trims a sliver. On an iPad
 * held in landscape the page was the whole window (1373x954 on an Air with More
 * Space): a 9:16 clip was blown up about 1.9x and cut to a third of its height, which
 * read as the video changing shape (owner, iPad Air, 2026-12-03). There the page
 * becomes a phone-shaped 9:16 column, centred on black, so the clip keeps its shape.
 *
 * Phones and upright iPads keep the full width: `undefined`.
 */
export const REVERB_ASPECT = 9 / 16;

export function reverbColumnWidth(windowWidth: number, pageHeight: number, landscapeTablet: boolean): number | undefined {
  if (!landscapeTablet || !(pageHeight > 0)) return undefined;
  return Math.min(windowWidth, Math.round(pageHeight * REVERB_ASPECT));
}
