import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Holding the heart opens the list of who liked the post, and must not also toggle the like.
 *
 * The post screen's heart had no long press at all, so on Android holding it did nothing useful
 * and a long hold counted as a tap (it unliked the post). With `onLongPress` set, a hold runs the
 * handler and the like stays as it was; a plain tap still toggles it.
 */

const mutate = vi.hoisted(() => vi.fn());

vi.mock('../../hooks/useSupabaseSocial', () => ({
  useToggleRemoteLike: () => ({ mutate }),
}));
vi.mock('../../lib/core/remoteConfig', () => ({ isSupabaseRemote: () => true }));
vi.mock('../../lib/core/analytics', () => ({ track: vi.fn() }));
vi.mock('../../lib/ui/sound', () => ({ playSoundEffect: vi.fn() }));
vi.mock('../ui/SpringCounter', async () => {
  const { Text } = await import('react-native');
  return { SpringCounter: ({ value }: { value: number }) => <Text>{String(value)}</Text> };
});
// The plain Pressable underneath: the spring wrapper is covered by AnimatedPressable.test.tsx.
vi.mock('../ui/AnimatedPressable', async () => {
  const { Pressable } = await import('react-native');
  return {
    AnimatedPressable: ({
      children,
      fadeOnPress: _f,
      depth: _d,
      haptic: _h,
      performanceMode: _p,
      ...rest
    }: Record<string, unknown> & { children?: React.ReactNode }) => (
      <Pressable {...(rest as object)}>{children}</Pressable>
    ),
  };
});

const { LikeButton } = await import('./LikeButton');

const HOLD_MS = 700; // past Pressable's 500 ms long-press delay

beforeEach(() => {
  mutate.mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const render = (ui: React.ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

function hold(el: HTMLElement) {
  fireEvent.mouseDown(el);
  act(() => {
    vi.advanceTimersByTime(HOLD_MS);
  });
  fireEvent.mouseUp(el);
  fireEvent.click(el);
}

describe('LikeButton long press', () => {
  it('runs onLongPress on a hold and leaves the like alone', () => {
    const onLongPress = vi.fn();
    render(<LikeButton echoId="e1" initialLikes={9} initialLiked onLongPress={onLongPress} />);

    hold(screen.getByRole('button', { name: 'Unlike' }));

    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
    // Still liked, still 9.
    expect(screen.getByRole('button', { name: 'Unlike' })).toBeTruthy();
    expect(screen.getByText('9')).toBeTruthy();
  });

  it('still toggles the like on a plain tap', () => {
    const onLongPress = vi.fn();
    render(<LikeButton echoId="e1" initialLikes={9} initialLiked onLongPress={onLongPress} />);

    fireEvent.click(screen.getByRole('button', { name: 'Unlike' }));

    expect(onLongPress).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toEqual({ echoId: 'e1', like: false });
    expect(screen.getByText('8')).toBeTruthy();
  });
});
