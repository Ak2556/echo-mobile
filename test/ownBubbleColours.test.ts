import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Your own message in Messages sits on a bubble filled with the theme accent, which is white in Midnight and
 * AMOLED. Anything drawn on it in a fixed white is invisible there. The colours come from lib/ui/ownBubble.ts
 * (built on `colors.onAccent`); this fails if the thread goes back to hard-coding one on your own side.
 */
const ROOT = resolve(__dirname, '..');
const SCREEN = readFileSync(join(ROOT, 'app/messages/[id].tsx'), 'utf8').split('\n');

/** `isMe ? <a fixed white> : ...`: the own-bubble branch of a ternary. The received branch may use white. */
const FIXED_WHITE_ON_OWN_SIDE =
  /\bisMe\s*\?\s*(ON_MEDIA|ON_STATUS|'rgba\(255,\s?255,\s?255|"rgba\(255,\s?255,\s?255|'#fff|"#fff|'#FFFFFF|"#FFFFFF)/i;

describe('your own bubble in Messages', () => {
  it('never draws a fixed white on its own side', () => {
    const offenders = SCREEN
      .map((line, i) => ({ n: i + 1, line: line.trim() }))
      .filter(({ line }) => FIXED_WHITE_ON_OWN_SIDE.test(line))
      .map(({ n, line }) => `app/messages/[id].tsx:${n}: ${line.slice(0, 110)}`);
    expect(offenders, 'use ownBubbleTones(colors.onAccent) from lib/ui/ownBubble').toEqual([]);
  });

  it('takes the text colour from onAccent, not a constant', () => {
    const source = SCREEN.join('\n');
    expect(source).toMatch(/const textColor = isMe \? colors\.onAccent : colors\.text;/);
    expect(source).toContain("from '../../lib/ui/ownBubble'");
  });

  it('keeps mentions and code readable on your own bubble, where the accent is the fill', () => {
    const source = SCREEN.join('\n');
    // two call sites: the message text and an image caption
    expect(source.match(/<FormattedText [^>]*onAccentBubble=\{isMe\}/g)?.length).toBe(2);
  });
});
