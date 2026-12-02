import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/** How long a video must be the one on screen before it counts as watched. */
export const VIEW_DWELL_MS = 2000;

// Videos already counted this session. The server keeps one view per user per
// echo, so a repeat insert only fails; remembering here saves the round trip
// and the error when the viewer scrolls back to a card or a list remounts it.
const MAX_REMEMBERED = 500;
const counted = new Set<string>();

/** Test hook: forget what this session has counted. */
export function resetDwellViews() {
  counted.clear();
}

type Options = {
  dwellMs?: number;
  /** Time with the app in the background is not time watching. */
  isForeground?: () => boolean;
};

/**
 * Counts a view for a video that has been the active one on screen for
 * `dwellMs`. Reverb used to count a view only when the viewer liked a video or
 * tapped through, so a clip watched to the end counted as zero. Scrolling past
 * before the dwell time, or leaving the screen, cancels the pending view.
 */
export function useDwellView(
  echoId: string,
  active: boolean,
  record: (echoId: string) => void,
  { dwellMs = VIEW_DWELL_MS, isForeground = () => AppState.currentState === 'active' }: Options = {},
) {
  // The callbacks live in refs so a re-render with a fresh inline function does
  // not restart the clock: a card re-renders often, and only the id, whether it
  // is active and the dwell time decide when the timer starts or stops.
  const recordRef = useRef(record);
  const foregroundRef = useRef(isForeground);
  useEffect(() => {
    recordRef.current = record;
    foregroundRef.current = isForeground;
  });

  useEffect(() => {
    if (!active || counted.has(echoId)) return;
    const timer = setTimeout(() => {
      if (!foregroundRef.current() || counted.has(echoId)) return;
      counted.add(echoId);
      if (counted.size > MAX_REMEMBERED) {
        const oldest = counted.values().next().value;
        if (oldest !== undefined) counted.delete(oldest);
      }
      recordRef.current(echoId);
    }, dwellMs);
    return () => clearTimeout(timer);
  }, [echoId, active, dwellMs]);
}
