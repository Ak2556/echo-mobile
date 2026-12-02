import { describe, expect, it } from 'vitest';
import { accentOnStage } from './accentOnStage';
import { BRAND } from './fixedColors';

describe('accentOnStage', () => {
  it('replaces the light theme\'s near-black accent, which vanished on the black editor', () => {
    expect(accentOnStage('#09090B')).toBe(BRAND.ember);
  });

  it('replaces any accent too dark to read on black', () => {
    expect(accentOnStage('#000000')).toBe(BRAND.ember);
    expect(accentOnStage('#1E3A8A')).toBe(BRAND.ember);
  });

  it('keeps an accent that already reads on black, so a custom accent still shows', () => {
    expect(accentOnStage('#FAFAFA')).toBe('#FAFAFA');
    expect(accentOnStage('#88C0D0')).toBe('#88C0D0');
    expect(accentOnStage('#7AA2F7')).toBe('#7AA2F7');
    expect(accentOnStage('#EBBCBA')).toBe('#EBBCBA');
  });

  it('falls back to the ember for a value it cannot read rather than guessing', () => {
    // readableOn treats an unparseable colour as dark; the editor must still show something.
    expect(accentOnStage('')).toBe(BRAND.ember);
  });
});
