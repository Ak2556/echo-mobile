// Which way the floating tab pill lies. Kept free of react-native so it can be tested.

/** The shortest window side that counts as an iPad rather than a phone. */
export const TABLET_MIN_SHORT_SIDE = 744;

/**
 * iPad held in landscape: the same pill as on the phone, stood up along the
 * left edge instead of lying along the bottom. Portrait, Split View, Slide Over
 * and phones keep it horizontal; desktop web has its own sidebar.
 */
export function usesVerticalTabBar(width: number, height: number, isDesktop: boolean): boolean {
  if (isDesktop) return false;
  return Math.min(width, height) >= TABLET_MIN_SHORT_SIDE && width > height;
}
