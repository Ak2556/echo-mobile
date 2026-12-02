import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text } from 'react-native';

/**
 * Which path a pressable takes: the spring one, or the plain one.
 *
 * The spring path creates five shared values and an animated style per button, serialised
 * to the UI thread when it mounts. A feed card has seven, and on a slow device creating
 * them as cards scrolled in was the largest block of JavaScript in a scroll. It does that
 * work even when animations are off, so a caller that asks for springs now gets them only
 * where they will run. Counting the shared values is the direct measure of that cost.
 */

const created = vi.hoisted(() => ({ sharedValues: 0 }));

// The style function the plain pressable hands to Pressable, kept so its press-in look can be read.
type PressStyle = (state: { pressed: boolean }) => { opacity: number; transform: { scale: number }[] };
const seen = vi.hoisted(() => ({ style: undefined as unknown }));

vi.mock('react-native', async () => {
  const actual = await vi.importActual<typeof import('react-native')>('react-native');
  const React = await import('react');
  const Pressable = React.forwardRef<unknown, { style?: unknown }>(function PressableSpy(props, ref) {
    seen.style = props.style;
    return React.createElement(actual.Pressable as never, { ...props, ref } as never);
  });
  return { ...actual, Pressable };
});

vi.mock('react-native-reanimated', async () => {
  const actual = await vi.importActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  return {
    ...actual,
    useSharedValue: <T,>(initial: T) => {
      created.sharedValues += 1;
      return { value: initial };
    },
  };
});

// Mutable between tests, so the type must stay wide rather than narrowing to the literal.
const profile = {
  reduceMotion: false,
  useBlur: true,
  pressAnimations: true,
  listAnimations: true,
  mountAnimations: true,
  maxBlurIntensity: 100,
  surfaceTier: 'blur' as 'blur' | 'solid' | 'shader',
};

vi.mock('../../lib/ui/performance', () => ({
  usePerformanceProfile: () => profile,
}));

const { useAppStore } = await import('../../store/useAppStore');
const { AnimatedPressable } = await import('./AnimatedPressable');

beforeEach(() => {
  cleanup();
  created.sharedValues = 0;
  seen.style = undefined;
  profile.reduceMotion = false;
  profile.pressAnimations = true;
  useAppStore.setState({ reduceAnimations: false });
});

const withSprings = (onPress?: () => void) =>
  render(
    <AnimatedPressable depth="soft" onPress={onPress}>
      <Text>go</Text>
    </AnimatedPressable>,
  );

describe('AnimatedPressable', () => {
  it('builds the spring set-up where the springs will run', () => {
    withSprings();
    expect(created.sharedValues).toBeGreaterThanOrEqual(5);
    expect(screen.getByText('go')).toBeTruthy();
  });

  it('skips it on a low-end device, where press animations are off', () => {
    profile.pressAnimations = false;
    withSprings();
    expect(created.sharedValues).toBe(0);
    expect(screen.getByText('go')).toBeTruthy();
  });

  it('skips it when reduced motion, Data Saver or glass-off turned animations off', () => {
    // glass off is the default profile, so this is what most people run
    profile.pressAnimations = false;
    profile.reduceMotion = true;
    withSprings();
    expect(created.sharedValues).toBe(0);
  });

  it('skips it when the person switched animations off in settings', () => {
    useAppStore.setState({ reduceAnimations: true });
    withSprings();
    expect(created.sharedValues).toBe(0);
  });

  it('creates nothing for a pressable that never asked for springs', () => {
    render(
      <AnimatedPressable>
        <Text>plain</Text>
      </AnimatedPressable>,
    );
    expect(created.sharedValues).toBe(0);
  });

  it('is still pressable on the plain path', () => {
    profile.pressAnimations = false;
    const onPress = vi.fn();
    withSprings(onPress);
    fireEvent.click(screen.getByText('go'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('the press feedback on the plain path', () => {
  const whenPressed = () => (seen.style as PressStyle)({ pressed: true });

  it('dims and shrinks on a low-end device that has no motion setting on', () => {
    profile.pressAnimations = false; // low end only: reduceMotion stays false
    withSprings();
    expect(whenPressed().opacity).toBe(0.85);
    expect(whenPressed().transform).toEqual([{ scale: 0.97 }]);
  });

  // The spring path never shrank where the springs were off. A shrink here would have been a new
  // look on every button of the default profile (glass off counts as reduced motion).
  it('only dims under reduced motion, Data Saver or glass off', () => {
    profile.pressAnimations = false;
    profile.reduceMotion = true;
    withSprings();
    expect(whenPressed().opacity).toBe(0.85);
    expect(whenPressed().transform).toEqual([{ scale: 1 }]);
  });

  it('only dims when the person switched animations off in settings', () => {
    useAppStore.setState({ reduceAnimations: true });
    withSprings();
    expect(whenPressed().opacity).toBe(0.85);
    expect(whenPressed().transform).toEqual([{ scale: 1 }]);
  });
});
