import { useCallback, useRef } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { Easing, makeMutable, withTiming, type SharedValue } from 'react-native-reanimated';
import { useAppStore } from '../../store/useAppStore';
import { useA11ySignals } from './a11ySignals';
import { START_TRACK, trackScroll, type ScrollTrack } from './tabBarScroll';

/**
 * The tab pill getting a little smaller as a feed is read down, and back to full size as it
 * is turned round. Every tab stays on it either way. There is one pill, so there is one value
 * for the whole app, and any screen can move it from its own scroll handler (useTabBarScroll).
 * The thresholds are in tabBarScroll.ts and the size it settles at is in app/(tabs)/_layout.tsx.
 */

let progress: SharedValue<number> | null = null;
let target = false;

/** 0 is the pill at full size, 1 is the pill at its smaller size. Created on first use. */
export function tabBarCollapse(): SharedValue<number> {
  if (!progress) progress = makeMutable(0);
  return progress;
}

/** Where the pill is going, not where it is mid-animation. */
export function isTabBarCollapsed(): boolean {
  return target;
}

export function setTabBarCollapsed(collapsed: boolean): void {
  if (collapsed === target) return;
  target = collapsed;
  // Getting smaller is a little slower than getting back: it should not catch the eye, and the full pill should be there.
  tabBarCollapse().value = withTiming(collapsed ? 1 : 0, {
    duration: collapsed ? 240 : 190,
    easing: Easing.out(Easing.cubic),
  });
}

/**
 * A scroll handler's side of it: call the returned function with the list's vertical offset.
 * Does nothing under reduced motion or a screen reader, where a control that changes size
 * under the thumb is worse than one that stays.
 */
export function useTabBarScroll(): (y: number) => void {
  const reduceAnimations = useAppStore(s => s.reduceAnimations);
  const { screenReaderEnabled } = useA11ySignals();
  const enabled = !reduceAnimations && !screenReaderEnabled;
  const track = useRef<ScrollTrack>(START_TRACK);

  return useCallback((y: number) => {
    // The shared flag is the truth, not what this screen last saw: a tab change or a tap on the
    // shrunk pill opens it without any screen being told.
    const next = trackScroll({ ...track.current, collapsed: isTabBarCollapsed() }, y);
    track.current = next;
    setTabBarCollapsed(enabled && next.collapsed);
  }, [enabled]);
}

/** `useTabBarScroll` for a list's `onScroll`, after whatever the screen already does with the event. */
export function useTabBarScrollEvent(
  also?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void,
): (e: NativeSyntheticEvent<NativeScrollEvent>) => void {
  const onOffset = useTabBarScroll();
  return useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    also?.(e);
    onOffset(e.nativeEvent.contentOffset.y);
  }, [also, onOffset]);
}
