import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Href } from 'expo-router';
import { isTabHref, openRoute } from './openRoute';

const router = vi.hoisted(() => ({
  push: vi.fn(),
  dismissTo: vi.fn(),
  navigate: vi.fn(),
  canDismiss: vi.fn(),
}));
vi.mock('expo-router', () => ({ router }));

/** true: a screen sits on top of the tab bar. false: the person is on a tab already. */
const screenOverTabs = (value: boolean) => router.canDismiss.mockReturnValue(value);

beforeEach(() => {
  router.push.mockClear();
  router.dismissTo.mockClear();
  router.navigate.mockClear();
  router.canDismiss.mockReset();
  screenOverTabs(true);
});

describe('isTabHref', () => {
  it('knows every bottom tab, with or without the group', () => {
    for (const tab of ['home', 'explore', 'chat', 'apps', 'notifications', 'watch', 'you']) {
      expect(isTabHref(`/(tabs)/${tab}` as Href)).toBe(true);
      expect(isTabHref(`/${tab}` as Href)).toBe(true);
    }
  });

  it('reads the pathname of an object href', () => {
    expect(isTabHref({ pathname: '/(tabs)/explore', params: { q: 'a' } })).toBe(true);
    expect(isTabHref({ pathname: '/thread/[id]', params: { id: '1' } })).toBe(false);
  });

  it('does not mistake other screens for tabs', () => {
    for (const href of ['/messages', '/settings', '/homework', '/chat-media/1', '/mini-apps/pomodoro', '/user/abc']) {
      expect(isTabHref(href as Href)).toBe(false);
    }
  });
});

describe('openRoute', () => {
  // 2026-11-25: pushing a tab from a screen outside the tabs stacked a whole new
  // tab navigator (feed, video, animations) on top of the old one. Three visits
  // to a switched-off screen took the app from 250 to 499 MB; enough of them ran
  // the Java heap out ("OutOfMemoryError" in a reanimated/svg draw).
  it('goes back to the tab bar already in the stack instead of pushing a copy', () => {
    openRoute('/(tabs)/home');
    expect(router.dismissTo).toHaveBeenCalledWith('/(tabs)/home');
    expect(router.push).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('keeps the params of a tab href', () => {
    const href = { pathname: '/(tabs)/explore', params: { q: 'chai' } } as const;
    openRoute(href);
    expect(router.dismissTo).toHaveBeenCalledWith(href);
  });

  // 2026-12-02: on Home, tapping a video tile did nothing. With no screen over the tabs there is
  // nothing to go back from, and dismissTo aims its POP_TO at the tab navigator, which has no such
  // action, so the call was dropped without an error. A hashtag on a feed post and the buttons on
  // an empty list were the same call and did nothing either.
  it('switches tabs when the person is already on one', () => {
    screenOverTabs(false);
    openRoute('/(tabs)/watch');
    expect(router.navigate).toHaveBeenCalledWith('/(tabs)/watch');
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps the params when it switches tabs', () => {
    screenOverTabs(false);
    const href = { pathname: '/(tabs)/watch', params: { echoId: 'abc' } } as const;
    openRoute(href);
    expect(router.navigate).toHaveBeenCalledWith(href);
  });

  it.each([true, false])('pushes every other screen as before (screen over the tabs: %s)', over => {
    screenOverTabs(over);
    openRoute('/messages');
    expect(router.push).toHaveBeenCalledWith('/messages');
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
