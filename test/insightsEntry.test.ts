import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The Insights screen is reached from the icon strip on the You tab, next to Bookmarks and Year in
 * Echo. The strip is icon-only, so the button has to say what it is to a screen reader, and unlike
 * Year in Echo the screen is not behind a feature flag, so the icon must not be either: a hidden
 * entry point is a screen nobody can find.
 */
describe('Insights entry point on the You tab', () => {
  const you = readFileSync('app/(tabs)/you.tsx', 'utf8');
  const at = you.indexOf("router.push('/insights')");

  it('is there', () => {
    expect(at).toBeGreaterThan(-1);
  });

  it('is a labelled button, not a tab', () => {
    const button = you.slice(Math.max(0, at - 200), at + 400);
    expect(button).toMatch(/accessibilityRole="button"/);
    expect(button).toMatch(/accessibilityLabel=\{ttx\('Insights'\)\}/);
    expect(button).toMatch(/<ChartBar\b/);
  });

  it('is not behind a feature flag the screen does not have', () => {
    expect(readFileSync('app/insights.tsx', 'utf8')).not.toMatch(/V2FeatureGuard|useFeature\(/);
    expect(you.slice(Math.max(0, at - 400), at)).not.toMatch(/\{\w+On \? \(/);
  });

  it('opens a screen that is registered in the stack', () => {
    expect(readFileSync('app/_layout.tsx', 'utf8')).toMatch(/<Stack\.Screen name="insights"/);
  });
});
