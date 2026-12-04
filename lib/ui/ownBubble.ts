/**
 * What is drawn on the accent-filled bubble of your own message in Messages.
 *
 * The bubble is filled with the theme accent, and the accent is not always dark: Midnight's is #FAFAFA, AMOLED's
 * #FFFFFF, Nord's #88C0D0, and people pick their own. The thread drew everything on it in a fixed white (the
 * message text, the quoted reply, the voice player), which is white on white in the two darkest themes (1.0:1) and
 * only 1.7 to 2.5:1 on the other dark ones. `colors.onAccent` is the colour that is readable on the accent,
 * whichever one it is (see `readableOn` in lib/ui/theme.ts), so everything on the bubble starts from that.
 *
 * Text and icons use it at full strength. `readableOn` only guarantees 4.5:1 at full strength: on a mid-tone accent
 * such as Nord Light's, even 80% of it falls under, so nothing that has to be read is made translucent. The
 * translucent tones below are for what only has to be seen: the quote card, its rule, a progress track, a chip.
 */

function channels(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isNaN(n) ? [255, 255, 255] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export interface OwnBubbleTones {
  /** Message text, the quoted preview, the duration, icons and the progress fill. Full strength. */
  text: string;
  /** The quote card's background. */
  quoteBg: string;
  /** The quote card's left rule. */
  quoteRule: string;
  /** The empty part of a progress track. */
  track: string;
  /** A small chip or round button sitting on the bubble. */
  chip: string;
  /** The background behind inline `code`. */
  codeBg: string;
}

/** Tones for content on your own bubble, from the `onAccent` colour of the current theme and accent. */
export function ownBubbleTones(onAccent: string): OwnBubbleTones {
  const [r, g, b] = channels(onAccent);
  const rgba = (a: number) => `rgba(${r},${g},${b},${a})`;
  return {
    text: onAccent,
    quoteBg: rgba(0.15),
    quoteRule: rgba(0.6),
    track: rgba(0.3),
    chip: rgba(0.22),
    codeBg: rgba(0.14),
  };
}
