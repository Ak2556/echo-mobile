import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MyRank } from '../../lib/retention/ranks';
import { RankCard } from './RankCard';

// vi.mock calls are hoisted above the imports, so RankCard sees these.
vi.mock('../../lib/ui/theme', () => ({
  useTheme: () => ({
    colors: {
      surface: '#fff', surfaceHover: '#f1f1f3', border: '#e4e4e7', text: '#09090b', textSecondary: '#52525b',
      textMuted: '#6e6e77', accent: '#09090b', warning: '#c2641a',
    },
    font: { bodyBold: {}, bodySemibold: {} },
    fontSizes: { body: 15, caption: 12 },
    radius: { card: 14, md: 10, sm: 6 },
    // Counts and sweeps settle at once, and nothing fades in, so a test reads the final state.
    reduceAnimations: true,
    animation: () => undefined,
  }),
}));
// The strings themselves are looked up through ttx; the identity keeps these tests about structure and numbers.
vi.mock('../../lib/i18n/i18n', () => ({ ttx: (s: string) => s }));

// Shortcuts open screens through openRoute, which knows how to reach a tab without stacking a second navigator.
const open = vi.fn();
vi.mock('../../lib/routing/openRoute', () => ({ openRoute: (...a: unknown[]) => open(...a) }));

let rank: MyRank | undefined;
vi.mock('../../hooks/useRanks', () => ({ useMyRank: () => ({ data: rank }) }));
let streak = 0;
vi.mock('../../lib/retention/retention', () => ({ useRetention: () => ({ streakDays: streak }) }));

// The profile of the owner on 2026-12-04: 751 points, one point into Resonant (750 to 2000).
const mine: MyRank = {
  points: 751,
  lastActiveAt: new Date().toISOString(),
  breakdown: { posts: 430, coauthor: 0, comments_received: 27, reposts_received: 12, likes_received: 180, comments_made: 102 },
};

const openDetails = () => fireEvent.click(screen.getByRole('button', { name: 'Details' }));

beforeEach(() => {
  cleanup();
  open.mockClear();
  rank = mine;
  streak = 1;
});

describe('RankCard: closed, it is compact', () => {
  it('shows the tier, the points, the ladder, how far to go and the streak in a line', () => {
    render(<RankCard />);
    expect(screen.getByText('Resonant')).not.toBeNull();
    expect(screen.getByText(/751 points · Active this week/)).not.toBeNull();
    expect(screen.getByText('Tier 5 of 6')).not.toBeNull();
    expect(screen.getByText('1,249 points to Luminary')).not.toBeNull();
    expect(screen.getByText('1 day streak')).not.toBeNull();
  });

  it('keeps everything else behind one button, which says it is closed', () => {
    render(<RankCard />);
    const button = screen.getByRole('button', { name: 'Details' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Where your points come from')).toBeNull();
    expect(screen.queryByText('Quickest ways to move up')).toBeNull();
    expect(screen.queryByText('Back tomorrow for day 2')).toBeNull();
    expect(screen.queryByText('How to earn points')).toBeNull();
  });

  it('is one progress bar for a screen reader, in points, saying what it means', () => {
    const { container } = render(<RankCard />);
    const bar = container.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute('aria-valuenow')).toBe('751');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('2000');
    const label = bar.getAttribute('aria-label') ?? '';
    expect(label).toContain('Resonant');
    expect(label).toContain('tier 5 of 6');
    expect(label).toContain('1,249 points to Luminary');
  });

  it('says it is the top tier at the top', () => {
    rank = { ...mine, points: 2400 };
    const { container } = render(<RankCard />);
    expect(screen.getByText('Top rank reached')).not.toBeNull();
    expect((container.querySelector('[role="progressbar"]') as HTMLElement).getAttribute('aria-label')).toContain('the top tier');
  });

  it('has no streak line when there is no streak', () => {
    streak = 0;
    render(<RankCard />);
    expect(screen.queryByText(/day streak/)).toBeNull();
  });
});

describe('RankCard: Details opens the rest, and closes it again', () => {
  it('opens the streak week, the breakdown and the shortcuts', () => {
    render(<RankCard />);
    openDetails();
    expect(screen.getByRole('button', { name: 'Details' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Back tomorrow for day 2')).not.toBeNull();
    expect(screen.getByText('Where your points come from')).not.toBeNull();
    expect(screen.getByText('Quickest ways to move up')).not.toBeNull();
  });

  it('shows the streak once: the line is replaced by the week', () => {
    render(<RankCard />);
    openDetails();
    expect(screen.getAllByText('1 day streak')).toHaveLength(1);
  });

  it('closes again', () => {
    render(<RankCard />);
    openDetails();
    openDetails();
    expect(screen.queryByText('Where your points come from')).toBeNull();
    expect(screen.getByText('1 day streak')).not.toBeNull();
  });
});

describe('RankCard: where your points came from', () => {
  it('leads with the biggest source and shows what counted for each', () => {
    render(<RankCard />);
    openDetails();
    expect(screen.getByText('Biggest source: Posts · 57%')).not.toBeNull();
    expect(screen.getByText('43 × 10')).not.toBeNull();
    expect(screen.getByText('180 × 1')).not.toBeNull();
    expect(screen.getByText('51 × 2')).not.toBeNull();
    expect(screen.getByText('430')).not.toBeNull();
  });

  it('leaves out a source that has given you nothing', () => {
    render(<RankCard />);
    openDetails();
    expect(screen.queryByText('Co-authored posts')).toBeNull();
  });

  it('has no breakdown for an account with no points yet, but still shows how to start', () => {
    rank = { points: 0, lastActiveAt: null, breakdown: { posts: 0, coauthor: 0, comments_received: 0, reposts_received: 0, likes_received: 0, comments_made: 0 } };
    streak = 0;
    render(<RankCard />);
    expect(screen.getByText('Newcomer')).not.toBeNull();
    openDetails();
    expect(screen.queryByText('Where your points come from')).toBeNull();
    expect(screen.getByText('Quickest ways to move up')).not.toBeNull();
  });
});

describe('RankCard: the streak', () => {
  it('shows the streak as a week and points at tomorrow', () => {
    streak = 1;
    render(<RankCard />);
    openDetails();
    expect(screen.getByText('1 day streak')).not.toBeNull();
    expect(screen.getByText('Back tomorrow for day 2')).not.toBeNull();
  });

  it('shows nothing about a streak when there is none, open or closed', () => {
    streak = 0;
    render(<RankCard />);
    openDetails();
    expect(screen.queryByText(/day streak/)).toBeNull();
  });

  it('still shows the streak, alone, when there is no rank to show yet', () => {
    rank = undefined;
    streak = 3;
    render(<RankCard />);
    expect(screen.getByText('3 day streak')).not.toBeNull();
    expect(screen.queryByText('Resonant')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
  });

  it('renders nothing with neither a rank nor a streak', () => {
    rank = undefined;
    streak = 0;
    const { container } = render(<RankCard />);
    expect(container.textContent).toBe('');
  });
});

describe('RankCard: the quickest ways to move up', () => {
  it('posting goes to the composer', () => {
    render(<RankCard />);
    openDetails();
    fireEvent.click(screen.getByRole('button', { name: 'Post an echo, +10 points' }));
    expect(open).toHaveBeenCalledWith('/create-post');
  });

  it('commenting goes to the feed, where the echoes are', () => {
    render(<RankCard />);
    openDetails();
    fireEvent.click(screen.getByRole('button', { name: 'Comment on an echo, +2 points' }));
    expect(open).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('says what the daily limits are, from the same rules the points use', () => {
    render(<RankCard />);
    openDetails();
    expect(screen.getByText('Up to 3 a day')).not.toBeNull();
    expect(screen.getByText('Up to 10 a day')).not.toBeNull();
  });

  it('offers nothing to move up to at the top tier', () => {
    rank = { ...mine, points: 2400 };
    render(<RankCard />);
    openDetails();
    expect(screen.queryByText('Quickest ways to move up')).toBeNull();
  });
});

describe('RankCard: the full list', () => {
  it('keeps every rule one more tap away, with the note that ranks never go down', () => {
    render(<RankCard />);
    openDetails();
    expect(screen.queryByText('Publish a post')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'How to earn points' }));
    expect(screen.getByText('Publish a post')).not.toBeNull();
    expect(screen.getByText('Co-author a post')).not.toBeNull();
    expect(screen.getByText(/Ranks never go down/)).not.toBeNull();
  });
});
