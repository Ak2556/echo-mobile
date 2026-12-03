/**
 * Where the floating mini-app bubble rests on a given screen.
 *
 * The bubble is Echo's only voice trigger (long-press), so it shows on every
 * signed-in screen. Its default spot, bottom-right above the tab bar, is free
 * only on the tab screens. Everywhere else that corner holds real controls:
 * the 2026-09-30 release audit found it covering the Calculator "+" key,
 * Shopping List's "+", World Clock's remove button, Flow's Share, Settings
 * toggles and the Delete Account row.
 *
 * So on screens whose bottom-right is not known to be free the bubble rests
 * lifted, up the right edge, clear of the bottom controls. The user's dragged
 * position is kept for the tab screens only; a drag on a lifted screen lasts
 * for that visit, so it cannot pull the tab position into a control.
 */
export const BUBBLE_SIZE = 44;

/** Tab screens whose bottom-right corner is free (Flow is not: Share lives there). */
const CORNER_FREE = new Set(['/', '/home', '/explore', '/apps', '/you', '/notifications']);

/** Fraction of screen height where the lifted bubble's top edge rests. */
export const LIFTED_FRACTION = 0.36;

export function cornerIsFree(pathname: string): boolean {
  return CORNER_FREE.has(pathname);
}

/** Default resting spot in the free corner: bottom-right, above the tab bar. */
export function cornerY(screenH: number): number {
  return screenH - BUBBLE_SIZE - 150;
}

export function liftedY(screenH: number): number {
  return Math.round(screenH * LIFTED_FRACTION);
}

/**
 * Screens without the tab bar whose bottom-right corner holds only scrolling content.
 *
 * Another person's profile (/user/[id]) puts Message and Share at the right end of its
 * action row, at about 0.37-0.41 of the height on the audit phone: exactly where the
 * lifted bubble rests (0.36-0.40), so Share was fully covered (Android UI walk,
 * 2026-12-03). Its bottom corner is the post grid, so the bubble rests there instead.
 * The saved tab position is not used here (it could be anywhere), and a drag here is
 * still not remembered.
 */
const CORNER_REST_PREFIXES = ['/user/'];

export function restsInCorner(pathname: string): boolean {
  return CORNER_REST_PREFIXES.some(prefix => pathname.startsWith(prefix));
}

/**
 * The lowest the bubble may sit: clear of the floating tab pill, whose top is
 * `tabBarClearance` above the bottom (layout.bottomBarClearance: the pill's offset and
 * height plus a 12pt gap), and never lower than the old fixed 90pt margin. The drag used
 * a literal 90, tuned for the pill when it tucked into the inset; on Android the pill now
 * sits above the navigation bar, so a bubble dragged to the bottom covered its top edge,
 * and with 3-button navigation the top of the You tab (2026-12-03 review).
 */
export function maxBubbleY(screenH: number, tabBarClearance: number): number {
  return screenH - BUBBLE_SIZE - Math.max(90, tabBarClearance);
}

/**
 * Resting y for the bubble on `pathname`. `savedY` is the user's persisted
 * drag position (negative when never dragged); it applies only where the
 * corner is free. `maxY` (maxBubbleY) also pulls up a position saved before
 * the pill moved, so nobody's bubble is left sitting on it.
 */
export function restingY(pathname: string, screenH: number, savedY: number, maxY: number = Infinity): number {
  if (cornerIsFree(pathname)) return Math.min(savedY >= 0 ? savedY : cornerY(screenH), maxY);
  if (restsInCorner(pathname)) return Math.min(cornerY(screenH), maxY);
  return Math.min(liftedY(screenH), maxY);
}

/**
 * Flow's right edge is a full column of controls (author + follow, like,
 * comment, save, download, share) anchored to the bottom, so its top moves
 * with screen height and no lifted y clears it everywhere. Once N2 moved that
 * column up out from under the tab bar, the lifted bubble landed on the
 * author's follow button. On Flow the bubble rests on the left edge, over
 * nothing but video.
 */
const LEFT_EDGE_ROUTES = new Set(['/watch']);
/**
 * Gap between the bubble and the screen edge, on both sides. Android's gesture navigation
 * claims roughly the outer 24 dp of each edge for Back, and a touch that starts there
 * never reaches the app: with the old 6 pt gap, half the bubble sat inside that strip, so a
 * drag or long-press started on its outer half sent the app to the launcher. 32 dp leaves
 * the whole bubble clear, with slack for a raised Back sensitivity.
 */
export const EDGE_MARGIN = 32;

/**
 * The tab screens. On an iPad held in landscape the tab pill stands up along their left
 * edge (lib/ui/tabBarOrientation), where it sat under the bubble: on Flow the bubble
 * rested on the pill's Home icon (iPad, 2026-12-03).
 */
const TAB_ROUTES = new Set(['/', '/home', '/explore', '/watch', '/chat', '/apps', '/you', '/notifications']);

export function isTabRoute(pathname: string): boolean {
  return TAB_ROUTES.has(pathname);
}

/** Gap between the bubble and the standing pill. */
export const RAIL_GAP = 12;

/**
 * The left-hand resting x: outside the Back-gesture strip, and right of the standing pill
 * when there is one. `railRight` is the pill's right edge, 0 when it lies along the bottom.
 */
export function leftRestX(railRight: number): number {
  return Math.max(EDGE_MARGIN, railRight > 0 ? railRight + RAIL_GAP : 0);
}

/**
 * Resting x for the bubble. `savedX` is the persisted drag (negative when never dragged);
 * it is clamped inside the margins so positions saved with the old 6 pt gap move clear of
 * the gesture strip too. `railRight`: see leftRestX.
 */
export function restingX(pathname: string, screenW: number, savedX: number, railRight = 0): number {
  const left = leftRestX(railRight);
  const right = screenW - BUBBLE_SIZE - EDGE_MARGIN;
  // Flow rests over the video on the left. With the pill standing there, Flow is a 9:16
  // column centred on black (lib/media/reverbColumn), so the black on the right is free.
  if (LEFT_EDGE_ROUTES.has(pathname)) return railRight > 0 ? right : left;
  if (savedX < 0) return right;
  return Math.min(Math.max(savedX, left), right);
}

/** A finished drag is remembered only where the corner is free. */
export function shouldPersistDrag(pathname: string): boolean {
  return cornerIsFree(pathname);
}

/** What the bubble is doing, for how visible it should be. */
export interface BubbleActivity { scrolling: boolean; keyboardOpen: boolean; dragging: boolean; listening?: boolean }

/**
 * Opacity at rest. Present, but it does not shout over the page. It was 0.55, which turned
 * the black bubble mid-grey with a pale icon: on the Android walk (2026-12-03) it read as a
 * disabled control. Scrolling and typing still fade it to BUBBLE_RECEDED_OPACITY.
 */
export const BUBBLE_REST_OPACITY = 0.8;
/** Opacity while something under it is moving or someone is typing. */
export const BUBBLE_RECEDED_OPACITY = 0.2;

/**
 * How visible the voice bubble is. Full while someone is holding it or it is listening, so
 * it reads as the live microphone; faint while the page scrolls or the keyboard is up, so it
 * never covers what is being read or typed; otherwise BUBBLE_REST_OPACITY.
 */
export function bubbleOpacity(a: BubbleActivity): number {
  if (a.dragging || a.listening) return 1;
  if (a.scrolling || a.keyboardOpen) return BUBBLE_RECEDED_OPACITY;
  return BUBBLE_REST_OPACITY;
}
