import { describe, expect, it } from 'vitest';
import { calculatorSizing, CALC_KEY_MAX, CALC_KEY_MIN, CALC_DISPLAY_MAX } from './calculatorLayout';

// The calculator used to size itself from the WINDOW height (minus a header estimate,
// floored at 540) wherever it was shown. In the floating panel it lives in a sheet body
// of about 516 pt on an iPhone 15, so ~690 pt of content overflowed upward, painted
// over the panel header (hiding and blocking its minimize and switch buttons) and was
// clipped at the sheet's top edge. These pin the sizing to the space it is given.

const heights = (from: number, to: number, step = 4) => {
  const out: number[] = [];
  for (let h = from; h <= to; h += step) out.push(h);
  return out;
};

describe('calculatorSizing: content fits the space it is given', () => {
  it('fits an iPhone 15 floating panel (about 516 pt) with no history', () => {
    const s = calculatorSizing(516, false);
    expect(s.fits).toBe(true);
    expect(s.contentHeight).toBeLessThanOrEqual(516);
  });

  it('fits a 17 Pro Max floating panel (about 591 pt) with or without history', () => {
    for (const hasHistory of [false, true]) {
      const s = calculatorSizing(591, hasHistory);
      expect(s.fits).toBe(true);
      expect(s.contentHeight).toBeLessThanOrEqual(591);
    }
  });

  it('whenever it says it fits, the content really is no taller than the space', () => {
    for (const hasHistory of [false, true]) {
      for (const h of heights(300, 1100)) {
        const s = calculatorSizing(h, hasHistory);
        if (s.fits) expect(s.contentHeight).toBeLessThanOrEqual(h);
      }
    }
  });

  it('says it does not fit only when even the smallest keys cannot, so the caller can scroll', () => {
    for (const hasHistory of [false, true]) {
      let lastNoFit = 0;
      let firstFit = Infinity;
      for (const h of heights(300, 1100, 1)) {
        const s = calculatorSizing(h, hasHistory);
        if (!s.fits) { lastNoFit = h; expect(s.keyHeight).toBe(CALC_KEY_MIN); }
        else firstFit = Math.min(firstFit, h);
      }
      expect(firstFit).toBeGreaterThan(lastNoFit); // one clean threshold, no flicker
      expect(lastNoFit).toBeGreaterThan(300);
    }
  });

  it('history chips take room from the keys, never give it to them', () => {
    for (const h of heights(400, 1000)) {
      expect(calculatorSizing(h, true).keyHeight).toBeLessThanOrEqual(calculatorSizing(h, false).keyHeight);
    }
  });
});

describe('calculatorSizing: sizes stay in range and behave sensibly', () => {
  it('keys never leave their range, however much room there is', () => {
    for (const hasHistory of [false, true]) {
      for (const h of heights(200, 2000, 8)) {
        const { keyHeight } = calculatorSizing(h, hasHistory);
        expect(keyHeight).toBeGreaterThanOrEqual(CALC_KEY_MIN);
        expect(keyHeight).toBeLessThanOrEqual(CALC_KEY_MAX);
      }
    }
  });

  it('uses the full-size layout when there is plenty of room, as the full-screen app always did', () => {
    const s = calculatorSizing(760, false);
    expect(s.keyHeight).toBe(CALC_KEY_MAX);
    expect(s.displayHeight).toBe(CALC_DISPLAY_MAX);
    expect(s.gap).toBe(10);
  });

  it('keys only shrink as the space shrinks', () => {
    for (const hasHistory of [false, true]) {
      let previous = Infinity;
      for (const h of heights(1000, 300, -4)) {
        const { keyHeight } = calculatorSizing(h, hasHistory);
        expect(keyHeight).toBeLessThanOrEqual(previous);
        previous = keyHeight;
      }
    }
  });

  it('uses tighter spacing in a small space', () => {
    expect(calculatorSizing(516, false).gap).toBe(8);
  });

  it('survives a height that is not usable yet (before the first measurement)', () => {
    for (const bad of [0, -5, NaN, Infinity]) {
      const s = calculatorSizing(bad, false);
      expect(Number.isFinite(s.keyHeight)).toBe(true);
      expect(Number.isFinite(s.displayHeight)).toBe(true);
    }
  });
});
