import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The photo editor draws on a black stage whatever the theme. The theme's accent
 * can be near-black (the light theme's is), so a selected tab, the chosen filter or
 * "Done" coloured with it is black on black. Everything on that stage uses the
 * accent made safe for it (lib/ui/accentOnStage.ts).
 */
describe('photo editor stage colours', () => {
  const source = readFileSync('components/feed/PhotoEditor.tsx', 'utf8');

  it('never draws on the stage with the raw theme accent', () => {
    // The one allowed mention turns the theme accent into the stage accent.
    const uses = source.split('\n').filter(line => line.includes('colors.accent'));
    expect(uses).toEqual(['  const stageAccent = accentOnStage(colors.accent);']);
  });

  it('colours "Done", the mode tabs and the chosen filter with the stage accent', () => {
    expect(source).toMatch(/dirty \? stageAccent : '#fff'/);
    expect(source).toMatch(/accent=\{stageAccent\}/);
    expect(source).toMatch(/preset === p\.key \? stageAccent/);
  });
});
