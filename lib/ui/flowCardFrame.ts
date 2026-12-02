/**
 * Where a Reverb card puts its video and its caption.
 *
 * On the video tab the floating tab pill sits over the bottom of the screen. The player covers its
 * box (`contentFit="cover"`), so a video given the whole card had its bottom ~90pt hidden under the
 * pill. With `clearTabBar` the video's box ends above the pill instead, and the caption and buttons
 * sit at the bottom of that box. Without it (the full-screen view from a post, which has no pill) the
 * video is full bleed and the caption clears the system inset.
 */
export interface FlowCardFrameInput {
  /** The card's whole height: a page of the list. */
  height: number;
  /** True where the floating tab pill sits over the bottom of the card. */
  clearTabBar: boolean;
  /** The pill's height and offset plus a gap: `useResponsiveLayout().bottomBarClearance`. */
  barClearance: number;
  insetBottom: number;
  isDesktop: boolean;
}

export interface FlowCardFrame {
  /** Height of the video's box, from the card's top. */
  videoHeight: number;
  /** How far the caption and button row's bottom edge sits above the card's bottom. */
  overlayBottom: number;
  /** Padding between the caption row's content and its own bottom edge. */
  overlayPaddingBottom: number;
}

/** Breathing room under the caption when it sits right above the pill. */
const OVER_PILL_PADDING = 12;

export function flowCardFrame({ height, clearTabBar, barClearance, insetBottom, isDesktop }: FlowCardFrameInput): FlowCardFrame {
  if (clearTabBar) {
    return {
      videoHeight: Math.max(0, height - barClearance),
      overlayBottom: barClearance,
      overlayPaddingBottom: OVER_PILL_PADDING,
    };
  }
  return {
    videoHeight: height,
    overlayBottom: 0,
    overlayPaddingBottom: insetBottom + (isDesktop ? 32 : 16),
  };
}
