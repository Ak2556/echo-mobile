import { describe, expect, it } from 'vitest';
import { getPairedTheme, type ThemeName } from './theme';

/**
 * Small text has to be readable in every theme, not only the default light one.
 *
 * The first walk of the Android app (2026-12-03) fixed the default light theme's muted grey (#A1A1AA at 2.46:1,
 * now #6E6E77 at 4.59:1) and wrote down that the other themes were not fixed: 70 of 162 text-on-surface pairs were
 * under the WCAG AA minimum of 4.5:1, Nord's muted text at 1.36:1 and Tokyo Night Day's at 1.55:1. This pins the
 * three text tokens on every surface they are drawn on, so a new theme or a tweak cannot take them back under.
 *
 * Not covered, on purpose: the status colours (danger, success, warning) and the accent. Those are icons and
 * large labels as often as small text, where 3:1 is the bar, and the accent is the user's own choice.
 */
const THEMES: ReadonlyArray<readonly [ThemeName, boolean]> = [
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

const TEXT_TOKENS = ['text', 'textSecondary', 'textMuted'] as const;
/** Everything small text is drawn on: the page, a card, a pressed card, a field, the tab bar. */
const SURFACES = ['bg', 'surface', 'surfaceHover', 'inputBg', 'tabBar'] as const;
const WCAG_AA_NORMAL_TEXT = 4.5;

function channel(hex: string, i: number): number {
  const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}
/** WCAG 2.x contrast ratio between two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('theme text contrast', () => {
  it('checks nine distinct themes, each the one it names', () => {
    // getPairedTheme falls back to Midnight or Light for a name it does not know, which would let a typo pass.
    const found = THEMES.map(([name, dark]) => getPairedTheme(name, dark));
    expect(new Set(found.map(t => t.name)).size).toBe(9);
    found.forEach((t, i) => expect(t.isDark, THEMES[i][0]).toBe(THEMES[i][1]));
  });

  it('measures colours it can read: every token is a #rrggbb value', () => {
    for (const [name, dark] of THEMES) {
      const theme = getPairedTheme(name, dark);
      for (const key of [...TEXT_TOKENS, ...SURFACES]) {
        expect(theme[key], `${name}.${key}`).toMatch(/^#[0-9a-fA-F]{6}$/);
      }
    }
  });

  it.each(THEMES)('%s: text, secondary and muted text reach 4.5:1 on every surface', (name, dark) => {
    const theme = getPairedTheme(name, dark);
    const misses: string[] = [];
    for (const token of TEXT_TOKENS) {
      for (const surface of SURFACES) {
        const ratio = contrast(theme[token], theme[surface]);
        if (ratio < WCAG_AA_NORMAL_TEXT) {
          misses.push(`${token} ${theme[token]} on ${surface} ${theme[surface]} is ${ratio.toFixed(2)}:1`);
        }
      }
    }
    expect(misses, `below ${WCAG_AA_NORMAL_TEXT}:1`).toEqual([]);
  });
});
