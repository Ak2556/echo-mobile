import { describe, expect, it, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useTheme, usePresenceUpdates } from './theme';
import { useAppStore } from '../../store/useAppStore';
import { usePresenceStore } from '../social/presenceCore';

/**
 * useTheme runs in every themed component on every render (350 call sites). It used to
 * build a new theme object each call and subscribe every caller to presence. The new
 * identity defeated memo and useMemo in everything that took `colors`, made Reanimated
 * re-serialise worklets that captured it, and a presence change re-rendered most of the
 * app. These pin the behaviour that fixed it.
 */
describe('useTheme', () => {
  beforeEach(() => {
    usePresenceStore.setState({ byUser: {} });
  });

  it('returns the same object when nothing it depends on has changed', () => {
    const { result, rerender } = renderHook(() => useTheme());
    const first = result.current;
    rerender();
    rerender();
    expect(result.current).toBe(first);
    expect(result.current.colors).toBe(first.colors);
  });

  it('returns a new theme when a setting it is built from changes', () => {
    const { result } = renderHook(() => useTheme());
    const before = result.current;
    act(() => useAppStore.setState({ accentColor: '#123456' }));
    expect(result.current).not.toBe(before);
    expect(result.current.colors.accent).toBe('#123456');
    act(() => useAppStore.setState({ accentColor: before.colors.accent === '#123456' ? '#654321' : before.colors.accent }));
  });

  it('is not rebuilt when only presence changes', () => {
    const { result } = renderHook(() => useTheme());
    const before = result.current;
    act(() => usePresenceStore.getState().apply([{ user_id: 'u1', online: true, last_active: 'recent' }]));
    expect(result.current).toBe(before);
  });

  it('still answers isUserOnline from the latest presence', () => {
    useAppStore.setState({ onlineStatus: true });
    const { result } = renderHook(() => useTheme());
    expect(result.current.isUserOnline('u1')).toBe(false);
    act(() => usePresenceStore.getState().apply([{ user_id: 'u1', online: true, last_active: 'recent' }]));
    // the same function now sees the new answer, with no re-render of the theme
    expect(result.current.isUserOnline('u1')).toBe(true);
  });

  it('reports nobody online when the user turned online status off', () => {
    usePresenceStore.setState({ byUser: { u1: { online: true, lastActive: 'recent' } } });
    act(() => useAppStore.setState({ onlineStatus: false }));
    const { result } = renderHook(() => useTheme());
    expect(result.current.isUserOnline('u1')).toBe(false);
    act(() => useAppStore.setState({ onlineStatus: true }));
  });
});

describe('usePresenceUpdates', () => {
  it('re-renders a component when presence changes, so an online dot stays current', () => {
    let renders = 0;
    renderHook(() => { renders++; return usePresenceUpdates(); });
    const before = renders;
    act(() => usePresenceStore.getState().apply([{ user_id: 'u2', online: true, last_active: 'today' }]));
    expect(renders).toBeGreaterThan(before);
  });
});
