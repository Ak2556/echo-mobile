/**
 * Whether a thread should scroll to its newest message when the keyboard opens.
 *
 * The keyboard takes space from the bottom of the list without scrolling it, so a
 * reader at the newest messages finds them cut off behind the message bar. Someone
 * who has scrolled back to read older messages should be left exactly where they
 * are, so this is only for a reader who is at, or within a message or two of, the
 * bottom. `distFromBottom` is the scroll distance still below the visible area.
 */
export const FOLLOW_KEYBOARD_WITHIN = 160;

export function shouldFollowKeyboard(distFromBottom: number, within: number = FOLLOW_KEYBOARD_WITHIN): boolean {
  return distFromBottom < within;
}
