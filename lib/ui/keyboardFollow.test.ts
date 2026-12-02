import { describe, expect, it } from 'vitest';
import { FOLLOW_KEYBOARD_WITHIN, shouldFollowKeyboard } from './keyboardFollow';

describe('shouldFollowKeyboard', () => {
  it('follows for a reader at the newest message', () => {
    expect(shouldFollowKeyboard(0)).toBe(true);
  });

  it('follows for a reader within a message or two of the bottom', () => {
    expect(shouldFollowKeyboard(FOLLOW_KEYBOARD_WITHIN - 1)).toBe(true);
  });

  it('leaves someone reading further back where they are', () => {
    expect(shouldFollowKeyboard(FOLLOW_KEYBOARD_WITHIN)).toBe(false);
    expect(shouldFollowKeyboard(2400)).toBe(false);
  });

  it('follows when the list is shorter than the screen (nothing below the fold)', () => {
    // A negative distance means the content ends above the bottom edge.
    expect(shouldFollowKeyboard(-300)).toBe(true);
  });
});
