/**
 * How tall the calculator's keys and display card should be for the space it is given.
 *
 * It used to size itself from the window height minus a header estimate, floored at
 * 540, wherever it was shown. In the floating panel it sits in a sheet body of only
 * about 516 pt on an iPhone 15, so roughly 690 pt of content overflowed upward, painted
 * over the panel header (hiding the minimize and switch buttons and blocking their
 * taps) and was clipped at the sheet's top edge, cutting off the display card's first
 * row. The space it really has is whatever its container measures, so that is what
 * this takes.
 *
 * The numbers below come from the calculator's render tree; keep them in step with it.
 */

export const CALC_KEY_MIN = 44;
export const CALC_KEY_MAX = 70;
export const CALC_DISPLAY_MIN = 104;
export const CALC_DISPLAY_MAX = 174;

/** Display card: 16 + 16 padding, 34 header row, 8 gap, 22 expression line, then the readout. */
const DISPLAY_CHROME = 32 + 34 + 8 + 22;
/** The readout line is at least `readoutSize + 10` tall, and `readoutSize` is at most 58. */
const READOUT_EXTRA = 10;
/** The row of recent-calculation chips inside the card: 8 gap + a chip of about 46. */
const HISTORY_ROW = 54;
/**
 * Everything that is not the display card or the five key rows: 12 under the card,
 * the 40 science row and the 12 under it, 12 over the caption, the 16 caption itself
 * and the 14 of bottom padding.
 */
const FIXED = 12 + 40 + 12 + 12 + 16 + 14;
/** Rounding and font-metric headroom, so "fits" is never off by a pixel. */
const SLACK = 4;
/** Used until the container has been measured. */
const DEFAULT_VIEWPORT = 640;

export interface CalculatorSizing {
  keyHeight: number;
  gap: number;
  /** The display card's minimum height; the card grows past it when its content needs more. */
  displayHeight: number;
  /** Total height of everything the calculator draws at these sizes. */
  contentHeight: number;
  /** False when even the smallest keys cannot fit, so the caller should let it scroll. */
  fits: boolean;
}

export function calculatorSizing(viewportHeight: number, hasHistory: boolean): CalculatorSizing {
  const viewport = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : DEFAULT_VIEWPORT;
  const gap = viewport < 660 ? 8 : 10;
  const displayHeight = Math.max(CALC_DISPLAY_MIN, Math.min(CALC_DISPLAY_MAX, Math.round(viewport * 0.26)));

  const contentFor = (keyHeight: number): number => {
    const readout = Math.min(58, keyHeight * 0.82);
    const natural = DISPLAY_CHROME + readout + READOUT_EXTRA + (hasHistory ? HISTORY_ROW : 0);
    return Math.max(displayHeight, natural) + FIXED + keyHeight * 5 + gap * 4;
  };

  for (let keyHeight = CALC_KEY_MAX; keyHeight >= CALC_KEY_MIN; keyHeight--) {
    const contentHeight = contentFor(keyHeight);
    if (contentHeight <= viewport - SLACK) return { keyHeight, gap, displayHeight, contentHeight, fits: true };
  }
  return { keyHeight: CALC_KEY_MIN, gap, displayHeight, contentHeight: contentFor(CALC_KEY_MIN), fits: false };
}
