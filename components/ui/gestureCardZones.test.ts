import { describe, expect, it } from 'vitest';
import { touchInBand } from './gestureCardZones';

const band = { pageY: 400, height: 120 };

describe('touchInBand', () => {
  it('is true for a touch inside the band', () => {
    expect(touchInBand(460, band)).toBe(true);
  });

  it('counts both edges as inside', () => {
    expect(touchInBand(400, band)).toBe(true);
    expect(touchInBand(520, band)).toBe(true);
  });

  it('is false above and below the band', () => {
    expect(touchInBand(399, band)).toBe(false);
    expect(touchInBand(521, band)).toBe(false);
  });

  it('is false when the band could not be measured', () => {
    // measure() returns null before the view is laid out; the card's own long
    // press then keeps working rather than being switched off.
    expect(touchInBand(460, null)).toBe(false);
    expect(touchInBand(460, undefined)).toBe(false);
  });
});
