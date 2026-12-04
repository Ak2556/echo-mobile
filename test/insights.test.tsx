import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';

/**
 * Lives in test/, not beside app/insights.tsx: expo-router treats every file under app/ as a route,
 * so a colocated test is compiled into the production bundle (see welcome.test.tsx).
 *
 * The theme, the store and the i18n layer are the real ones, so the colours, the Hindi table and the
 * reading direction this exercises are the ones the app ships. Only the data hook and the router are
 * stood in for.
 */

const h = vi.hoisted(() => ({
  state: {
    data: undefined as unknown,
    error: null as unknown,
    isLoading: false,
    isError: false,
    refetch: vi.fn(() => Promise.resolve()),
  },
  requested: [] as number[],
  push: vi.fn(),
  rtl: { on: false },
}));

vi.mock('../hooks/useMyInsights', () => ({
  useMyInsights: (days: number) => {
    h.requested.push(days);
    return h.state;
  },
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: h.push, back: vi.fn(), replace: vi.fn(), canGoBack: () => false }),
  router: { canGoBack: () => false, back: vi.fn(), replace: vi.fn() },
}));
vi.mock('../lib/i18n/i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/i18n/i18n')>();
  return { ...actual, useI18n: () => ({ ...actual.useI18n(), isRTL: h.rtl.on }) };
});

import { useAppStore } from '../store/useAppStore';
import { parseInsights } from '../lib/insights/insights';

const day = (d: string, o: Record<string, number> = {}) => ({ day: d, views: 0, viewers: 0, likes: 0, comments: 0, reposts: 0, followers: 0, ...o });

const PAYLOAD = {
  days: 30,
  tz: 'UTC',
  from: '2026-11-05',
  to: '2026-12-04',
  totals: { views: 40, viewers: 7, likes: 6, comments: 3, reposts: 1, followers: 2 },
  previous: { views: 20, viewers: 5, likes: 6, comments: 4, reposts: 0, followers: 0 },
  all_time: { echoes: 12, likes: 88, comments: 17, reposts: 5, followers: 14 },
  // 4 and 5 viewers on two days, 7 different people over the period: the days do not add up to it.
  daily: [day('2026-12-02', { views: 10, viewers: 4, likes: 1 }), day('2026-12-03', { views: 30, viewers: 5, likes: 5 }), day('2026-12-04')],
  top_viewed: [
    { id: 'e1', title: 'T', prompt: 'What I think about long walks', response: '', post_type: 'text', created_at: '2026-12-01T09:00:00Z', views: 30, likes: 5, comments: 2, reposts: 1 },
    { id: 'e2', title: 'Photo post', prompt: 'Photo post', response: '', post_type: 'photo', created_at: '2026-11-20T09:00:00Z', views: 10, likes: 1, comments: 1, reposts: 0 },
  ],
  top_engaged: [
    { id: 'e1', title: 'T', prompt: 'What I think about long walks', response: '', post_type: 'text', created_at: '2026-12-01T09:00:00Z', views: 30, likes: 5, comments: 2, reposts: 1 },
  ],
};

function show(payload: unknown) {
  h.state.data = parseInsights(payload);
  h.state.isLoading = false;
  h.state.isError = false;
  h.state.error = null;
}

async function mount() {
  const { default: InsightsScreen } = await import('../app/insights');
  return render(React.createElement(InsightsScreen));
}

beforeEach(() => {
  cleanup();
  h.requested.length = 0;
  h.push.mockClear();
  h.state.refetch.mockClear();
  h.rtl.on = false;
  useAppStore.setState({ appLanguage: 'en', reduceAnimations: true });
  show(PAYLOAD);
});

describe('Insights screen', () => {
  it('shows a spinner while the first numbers load', async () => {
    h.state.data = undefined;
    h.state.isLoading = true;
    await mount();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByText('Engagement rate')).toBeNull();
  });

  it('offers a retry when the numbers cannot load', async () => {
    h.state.data = undefined;
    h.state.isError = true;
    h.state.error = new Error('Network request failed');
    await mount();
    fireEvent.click(screen.getByText('Try again'));
    expect(h.state.refetch).toHaveBeenCalled();
  });

  it('gives a new account a real empty state that leads to posting', async () => {
    show({ ...PAYLOAD, all_time: { echoes: 0, likes: 0, comments: 0, reposts: 0, followers: 0 }, totals: {}, previous: {}, daily: [], top_viewed: [], top_engaged: [] });
    await mount();
    expect(screen.getByText('Nothing to measure yet')).toBeTruthy();
    expect(screen.queryByText('Engagement rate')).toBeNull();
    fireEvent.click(screen.getByText('Create an echo'));
    expect(h.push).toHaveBeenCalledWith('/create-post');
  });

  it('shows the totals with how each moved from the period before', async () => {
    await mount();
    // A real base is told as a percentage.
    expect(screen.getByRole('button', { name: /^Views, 40\./ }).getAttribute('aria-label')).toContain('Up 100%');
    expect(screen.getByRole('button', { name: /^Likes, 6\./ }).getAttribute('aria-label')).toContain('No change');
    // A tiny base is told as a count: 5 to 7 people, 4 to 3 comments. A percentage would swing wildly.
    expect(screen.getByRole('button', { name: /^People reached, 7\./ }).getAttribute('aria-label')).toContain('Up 2 compared');
    expect(screen.getByRole('button', { name: /^Comments, 3\./ }).getAttribute('aria-label')).toContain('Down 1 compared');
    // Nothing last period and something now is "New", not an infinite percentage.
    expect(screen.getByRole('button', { name: /^Re-echoes, 1\./ }).getAttribute('aria-label')).toContain('New');
    expect(screen.getByRole('button', { name: /^New followers, 2\./ }).getAttribute('aria-label')).toContain('New');
  });

  it('does not invent a comparison when the period before is out of reach', async () => {
    show({ ...PAYLOAD, days: 90, previous: null });
    await mount();
    const label = screen.getByRole('button', { name: /^Views, 40/ }).getAttribute('aria-label')!;
    expect(label).toBe('Views, 40');
  });

  it('works out the engagement rate from the same totals', async () => {
    await mount();
    // (6 + 3 + 1) / 40
    expect(screen.getByLabelText(/^Engagement rate, 25%/)).toBeTruthy();
  });

  it('says so, rather than showing 0%, when nothing was viewed', async () => {
    show({ ...PAYLOAD, totals: { views: 0, likes: 2, comments: 0, reposts: 0, followers: 0 }, previous: null, daily: [day('2026-12-04')] });
    await mount();
    expect(screen.getByLabelText(/^Engagement rate, Not enough views yet/)).toBeTruthy();
  });

  it('describes the chart as one image with the same facts as the caption', async () => {
    await mount();
    const chart = screen.getByRole('img');
    const label = chart.getAttribute('aria-label')!;
    expect(label).toContain('Views per day');
    expect(label).toContain('Total 40');
    expect(label).toContain('Peak: 30');
    expect(label).toContain('Dec 3');
  });

  it('charts whichever number is tapped, and marks it selected', async () => {
    await mount();
    expect(screen.getByRole('button', { name: /^Views, 40/ }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Likes, 6\./ }));
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Likes per day');
    expect(screen.getByRole('button', { name: /^Likes, 6\./ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /^Views, 40/ }).getAttribute('aria-selected')).toBe('false');
  });

  it('charts people reached and totals them as the distinct people of the period, not the sum of the days', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /^People reached, 7\./ }));
    const label = screen.getByRole('img').getAttribute('aria-label')!;
    expect(label).toContain('People reached per day');
    // 4 + 5 daily viewers, but 7 different people over the period: the server's distinct count wins.
    expect(label).toContain('Total 7');
    expect(label).not.toContain('Total 9');
  });

  it('warns that an engagement rate on very few views can swing', async () => {
    await mount();
    expect(screen.queryByText('Based on very few views, so it can swing a lot.')).toBeNull();
    cleanup();
    show({ ...PAYLOAD, totals: { views: 4, viewers: 2, likes: 3, comments: 0, reposts: 0, followers: 0 }, previous: null });
    await mount();
    expect(screen.getByText('Based on very few views, so it can swing a lot.')).toBeTruthy();
    expect(screen.getByLabelText(/^Engagement rate, 75%.*very few views/)).toBeTruthy();
  });

  it('says a quiet period was quiet, and still shows the screen', async () => {
    show({
      ...PAYLOAD,
      totals: { views: 0, likes: 0, comments: 0, reposts: 0, followers: 0 },
      previous: { views: 3, likes: 0, comments: 0, reposts: 0, followers: 0 },
      daily: [day('2026-12-03'), day('2026-12-04')],
      top_viewed: [], top_engaged: [],
    });
    await mount();
    expect(screen.queryByText('Nothing to measure yet')).toBeNull();
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('No activity in this period');
    expect(screen.getByText('No views in this period yet.')).toBeTruthy();
    expect(screen.getByText('All time')).toBeTruthy();
  });

  it('asks for the period that is picked', async () => {
    await mount();
    expect(h.requested.at(-1)).toBe(30);
    expect(screen.getByRole('tab', { name: 'Last 30 days' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Last 7 days' }));
    expect(h.requested.at(-1)).toBe(7);
    expect(screen.getByRole('tab', { name: 'Last 7 days' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Last 90 days' }));
    expect(h.requested.at(-1)).toBe(90);
  });

  it('lists the top echoes by what the author wrote, and opens one', async () => {
    await mount();
    const row = screen.getAllByRole('button', { name: /^1\. What I think about long walks\./ })[0];
    expect(row.getAttribute('aria-label')).toContain('Views 30');
    fireEvent.click(row);
    expect(h.push).toHaveBeenCalledWith({ pathname: '/thread/[id]', params: { id: 'e1' } });
  });

  it('names a bare photo by its type, never by the old "Photo post" placeholder', async () => {
    await mount();
    expect(screen.getByRole('button', { name: /^2\. Photo echo\./ })).toBeTruthy();
    expect(screen.queryByText('Photo post')).toBeNull();
  });

  it('shows lifetime figures that leave out views, which cannot be known past 90 days', async () => {
    await mount();
    const allTime = screen.getByText('All time').parentElement!;
    expect(within(allTime).getByLabelText('Likes, 88')).toBeTruthy();
    expect(within(allTime).getByLabelText('Echoes, 12')).toBeTruthy();
    expect(within(allTime).getByLabelText('Followers, 14')).toBeTruthy();
    expect(within(allTime).queryByLabelText(/^Views/)).toBeNull();
  });

  it('never names a person', async () => {
    await mount();
    expect(screen.getByText(/never show who viewed, liked or followed, and leave out your own/)).toBeTruthy();
  });

  it('lays the period control out right-to-left in a right-to-left language', async () => {
    await mount();
    expect(screen.getByRole('tablist')).toHaveStyle({ flexDirection: 'row' });
    cleanup();
    h.rtl.on = true;
    await mount();
    expect(screen.getByRole('tablist')).toHaveStyle({ flexDirection: 'row-reverse' });
  });

  it('reads in Hindi when Hindi is the language', async () => {
    useAppStore.setState({ appLanguage: 'hi' });
    await mount();
    expect(screen.getByText('इनसाइट्स')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'पिछले 7 दिन' })).toBeTruthy();
    expect(screen.getByText('सबसे ज़्यादा देखे गए')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^पसंद, 6\./ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^पहुंचे लोग, 7\./ })).toBeTruthy();
  });
});
