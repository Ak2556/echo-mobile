import { describe, expect, it } from 'vitest';
import { flowCardFrame } from './flowCardFrame';
import { tabPillMetrics } from './responsive';

/**
 * The owner's screenshot (2026-12-02): "some part of reverb videos is getting hidden behind the tab
 * bar". The player covers its box, so the box must end above the pill. The pill's height and offset
 * come from tabPillMetrics, so these numbers follow the real pill.
 */
const phone = { height: 915, insetBottom: 24, isDesktop: false };
const pill = tabPillMetrics(phone.insetBottom);
const barClearance = pill.pillBottom + pill.pillHeight + 12;

describe('flowCardFrame on the video tab (pill below)', () => {
  const f = flowCardFrame({ ...phone, clearTabBar: true, barClearance });

  it('ends the video above the top of the pill, with the 12pt gap', () => {
    const pillTop = phone.height - (pill.pillBottom + pill.pillHeight);
    const videoBottom = f.videoHeight;
    expect(videoBottom).toBeLessThanOrEqual(pillTop);
    expect(pillTop - videoBottom).toBe(12);
  });

  it('puts the caption row at the bottom of the video box, not over the pill', () => {
    expect(f.overlayBottom).toBe(barClearance);
    expect(phone.height - f.overlayBottom).toBe(f.videoHeight);
  });

  it('keeps the whole video above the pill on a small phone too', () => {
    const small = flowCardFrame({ height: 640, clearTabBar: true, barClearance, insetBottom: 0, isDesktop: false });
    expect(small.videoHeight).toBe(640 - barClearance);
    expect(small.videoHeight).toBeGreaterThan(0);
  });

  it('never goes negative when the card is shorter than the pill clearance', () => {
    expect(flowCardFrame({ ...phone, height: 40, clearTabBar: true, barClearance }).videoHeight).toBe(0);
  });
});

describe('flowCardFrame without a pill (full-screen view of a post, desktop)', () => {
  it('keeps the video full bleed and the caption clear of the system inset', () => {
    const f = flowCardFrame({ ...phone, clearTabBar: false, barClearance });
    expect(f.videoHeight).toBe(phone.height);
    expect(f.overlayBottom).toBe(0);
    expect(f.overlayPaddingBottom).toBe(phone.insetBottom + 16);
  });

  it('keeps the wider desktop padding', () => {
    const f = flowCardFrame({ ...phone, insetBottom: 0, isDesktop: true, clearTabBar: false, barClearance: 12 });
    expect(f.overlayPaddingBottom).toBe(32);
  });
});
