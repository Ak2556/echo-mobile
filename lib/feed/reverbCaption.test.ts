import { describe, expect, it } from 'vitest';
import { captionLines } from './reverbCaption';

describe('captionLines', () => {
  it('drops blank and dots-only lines', () => {
    expect(captionLines('My eccentric friend 😂😂\n.\n....\n\n  ')).toEqual(['My eccentric friend 😂😂']);
  });
  it('keeps real lines in order, trimmed', () => {
    expect(captionLines('  First line \r\n.\nSecond #tag')).toEqual(['First line', 'Second #tag']);
  });
  it('keeps an emoji-only line and a number-only line', () => {
    expect(captionLines('🔥🔥\n2026')).toEqual(['🔥🔥', '2026']);
  });
  it('handles empty input', () => {
    expect(captionLines('')).toEqual([]);
    expect(captionLines(undefined)).toEqual([]);
    expect(captionLines(null)).toEqual([]);
  });
});
