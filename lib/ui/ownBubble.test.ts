import { describe, expect, it } from 'vitest';
import { getPairedTheme, readableOn, type ThemeName } from './theme';
import { ownBubbleTones } from './ownBubble';

/**
 * What you send in Messages sits on a bubble filled with the accent. The thread drew it in a fixed white, so in
 * Midnight (#FAFAFA) and AMOLED (#FFFFFF) a sent message was white on white. This pins that what is drawn on the
 * bubble is readable on whichever accent there is.
 */
const THEMES: readonly (readonly [ThemeName, boolean])[] = [
  ['midnight', true],
  ['amoled', true],
  ['nord', true],
  ['tokyonight', true],
  ['rosepine', true],
  ['light', false],
  ['nord_light', false],
  ['tokyonight_day', false],
  ['rosepine_dawn', false],
];

function channel(hex: string, i: number): number {
  const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}
function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function hsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

describe('text on your own bubble', () => {
  it.each(THEMES)('%s: what you send is readable on the theme accent', (name, dark) => {
    const theme = getPairedTheme(name, dark);
    const tones = ownBubbleTones(readableOn(theme.accent));
    const ratio = contrast(tones.text, theme.accent);
    expect(ratio, `${name}: ${tones.text} on accent ${theme.accent}`).toBeGreaterThanOrEqual(4.5);
  });

  it('the fixed white it used to be is white on white in the two darkest themes', () => {
    // The bug, as a fact about the data. If a theme change ever makes white work on these again, this says so.
    expect(contrast('#FFFFFF', getPairedTheme('midnight', true).accent)).toBeLessThan(1.5);
    expect(contrast('#FFFFFF', getPairedTheme('amoled', true).accent)).toBeLessThan(1.5);
  });

  it('holds for any accent someone picks, not only the built-in ones', () => {
    // `readableOn` chooses between #FFFFFF and #09090B. For an accent whose luminance sits in a thin band around
    // where the two swap (about 0.183 to 0.1925: a medium red or orange such as #DD3C3C) neither reaches 4.5:1, and
    // the one it picks gives 4.33:1 at worst. Everywhere else it is 4.5:1 or better, so that is what is pinned;
    // inside the band the floor is 4.3:1. Making the dark option pure black would close the band (best case 4.58:1).
    const BAND_LOW = 0.183;
    const BAND_HIGH = 0.1925;
    const misses: string[] = [];
    let checked = 0;
    let inBand = 0;
    for (let h = 0; h < 360; h += 10) {
      for (const s of [0, 0.3, 0.7, 1]) {
        for (let l = 0.05; l <= 0.951; l += 0.05) {
          const accent = hsl(h, s, l);
          const text = ownBubbleTones(readableOn(accent)).text;
          checked += 1;
          const lum = luminance(accent);
          const band = lum > BAND_LOW && lum <= BAND_HIGH;
          if (band) inBand += 1;
          const floor = band ? 4.3 : 4.5;
          const ratio = contrast(text, accent);
          if (ratio < floor) misses.push(`${text} on ${accent} is ${ratio.toFixed(2)}:1 (needs ${floor})`);
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
    expect(inBand, 'the band is thin: most accents are held to 4.5:1').toBeLessThan(checked * 0.02);
    expect(misses.slice(0, 5), `${misses.length} of ${checked} accents`).toEqual([]);
  });
});

describe('ownBubbleTones', () => {
  it('uses the on-accent colour itself, at full strength, for anything that has to be read', () => {
    expect(ownBubbleTones('#FFFFFF').text).toBe('#FFFFFF');
    expect(ownBubbleTones('#09090B').text).toBe('#09090B');
  });

  it('derives the translucent decoration from the same colour', () => {
    expect(ownBubbleTones('#FFFFFF').quoteBg).toBe('rgba(255,255,255,0.15)');
    expect(ownBubbleTones('#09090B').quoteBg).toBe('rgba(9,9,11,0.15)');
    expect(ownBubbleTones('#09090B').track).toBe('rgba(9,9,11,0.3)');
  });

  it('accepts a 3-digit colour and does not return NaN for a bad one', () => {
    expect(ownBubbleTones('#fff').chip).toBe('rgba(255,255,255,0.22)');
    expect(ownBubbleTones('not-a-colour').chip).toBe('rgba(255,255,255,0.22)');
  });
});
