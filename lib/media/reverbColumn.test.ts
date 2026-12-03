import { describe, expect, it } from 'vitest';
import { REVERB_ASPECT, reverbColumnWidth } from './reverbColumn';

describe('Reverb page width', () => {
  it('phones and upright iPads keep the full width', () => {
    expect(reverbColumnWidth(440, 956, false)).toBeUndefined();
    expect(reverbColumnWidth(954, 1373, false)).toBeUndefined();
  });

  it("an iPad in landscape gets a 9:16 column: the owner's Air with More Space", () => {
    // 954 * 9/16 = 536.6
    expect(reverbColumnWidth(1373, 954, true)).toBe(537);
  });

  it('an iPad Air 11 and a 13-inch Pro in landscape', () => {
    expect(reverbColumnWidth(1180, 820, true)).toBe(461);
    expect(reverbColumnWidth(1376, 1032, true)).toBe(581);
  });

  it('the column has the clip shape, so cover neither magnifies nor crops a 9:16 clip', () => {
    const height = 954;
    const width = reverbColumnWidth(1373, height, true)!;
    expect(Math.abs(width / height - REVERB_ASPECT)).toBeLessThan(0.002);
  });

  it('never wider than the window, and nothing before the list is measured', () => {
    expect(reverbColumnWidth(300, 954, true)).toBe(300);
    expect(reverbColumnWidth(1373, 0, true)).toBeUndefined();
  });
});
