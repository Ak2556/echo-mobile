import { useEffect, useRef, useState } from 'react';
import { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { useTheme } from '../../lib/ui/theme';

const SWEEP_MS = 700;
const COUNT_MS = 600;

/**
 * A width that sweeps from nothing to `target` (0..1 of its parent) when it first appears, and follows the value
 * after that. It sits at the target straight away when the person has asked for reduced motion.
 */
export function useRevealWidth(target: number, delayMs = 0) {
  const { reduceAnimations } = useTheme();
  const progress = useSharedValue(reduceAnimations ? target : 0);
  useEffect(() => {
    progress.value = reduceAnimations
      ? target
      : withDelay(delayMs, withTiming(target, { duration: SWEEP_MS, easing: Easing.out(Easing.cubic) }));
  }, [target, delayMs, reduceAnimations, progress]);
  return useAnimatedStyle(() => ({ width: `${Math.round(progress.value * 1000) / 10}%` }));
}

/**
 * A whole number that counts up to `target` the first time it is shown and again whenever it changes, so a new
 * point moves the figure rather than swapping it. Shows the target straight away under reduced motion. Screen
 * readers should be given the final value, not this one.
 */
export function useCountUp(target: number): number {
  const { reduceAnimations } = useTheme();
  const [shown, setShown] = useState(reduceAnimations ? target : 0);
  const current = useRef(reduceAnimations ? target : 0);

  useEffect(() => {
    if (reduceAnimations) {
      current.current = target;
      setShown(target);
      return undefined;
    }
    const from = current.current;
    const started = Date.now();
    let frame = 0;
    const tick = () => {
      const t = Math.min(1, (Date.now() - started) / COUNT_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      current.current = Math.round(from + (target - from) * eased);
      setShown(current.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, reduceAnimations]);

  return shown;
}
