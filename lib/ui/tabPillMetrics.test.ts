import { describe, expect, it } from 'vitest';
import { tabPillMetrics } from './responsive';

/**
 * Android UI walk, 2026-12-03 (Pixel 10 Pro XL, edge-to-edge): the pill sat 8dp inside the
 * navigation-bar inset. With gesture navigation it crowded the handle; with 3-button
 * navigation its bottom edge covered the buttons.
 */
describe('tabPillMetrics', () => {
  it('keeps the pill wholly above the Android navigation bar, gestures or buttons', () => {
    for (const inset of [24, 48]) {
      const { pillBottom } = tabPillMetrics(inset, 'android');
      expect(pillBottom).toBeGreaterThanOrEqual(inset + 8);
    }
  });

  it('still tucks into the iOS home-indicator inset as before', () => {
    expect(tabPillMetrics(34, 'ios').pillBottom).toBe(26);
  });

  it('never sits closer than 10pt to the edge on either platform', () => {
    expect(tabPillMetrics(0, 'ios').pillBottom).toBe(10);
    expect(tabPillMetrics(0, 'android').pillBottom).toBe(10);
  });

  it('keeps the same pill height', () => {
    expect(tabPillMetrics(24, 'android').pillHeight).toBe(62);
    expect(tabPillMetrics(34, 'ios').pillHeight).toBe(62);
  });
});
