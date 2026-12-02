import { BRAND } from './fixedColors';
import { readableOn } from './theme';

/**
 * The theme's accent, made safe to draw on a black stage.
 *
 * The photo editor sits on a black stage whatever the theme, but its selected
 * states (the active tab, the chosen filter, "Done" once you have edited) were
 * drawn in `colors.accent`. The accent is chosen by the theme or the user, and the
 * light theme's is near-black, so on that stage the selected tab, the chosen
 * filter's name and "Done" itself vanished: black on black.
 *
 * An accent light enough to read on black is kept, so a custom accent still shows
 * on the editor. A dark one falls back to Echo's own ember, which reads on black in
 * every theme.
 */
export function accentOnStage(accent: string): string {
  // readableOn returns near-black text only for a light fill, so a light accent is
  // exactly one that stands out against black.
  return readableOn(accent) === '#FFFFFF' ? BRAND.ember : accent;
}
