import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import React from 'react';

const appStateListeners: ((s: string) => void)[] = [];
vi.mock('react-native', async (orig) => {
  const rn = await orig<typeof import('react-native')>();
  return {
    ...rn,
    AppState: {
      ...rn.AppState,
      addEventListener: (_t: string, cb: (s: string) => void) => { appStateListeners.push(cb); return { remove: () => {} }; },
    },
  };
});

vi.mock('../../lib/ui/theme', () => ({
  useTheme: () => ({
    colors: { text: '#111', textSecondary: '#555', textMuted: '#777', border: '#ddd', surface: '#fff' },
    font: { display: {}, bodySemibold: {}, bodyMedium: {} },
    fontSizes: { body: 16, meta: 13, caption: 12 },
  }),
}));
vi.mock('../../lib/ui/responsive', () => ({ useResponsiveLayout: () => ({ gutter: 16, isPhone: true }) }));
vi.mock('../../lib/i18n/i18n', () => ({ ttx: (s: string) => s }));

const state = { moodToneSharing: false, personalizedNotifications: true, proactiveAiEnabled: true };
const setMoodToneSharing = vi.fn((v: boolean) => { state.moodToneSharing = v; });
vi.mock('../../store/useAppStore', () => ({
  useAppStore: (sel: (s: Record<string, unknown>) => unknown) => sel({ ...state, setMoodToneSharing }),
}));

const mood = {
  due: true, answered: false,
  recordMood: vi.fn((level: number) => ({ level, at: new Date().toISOString() })),
  dismiss: vi.fn(),
  markAnswered: vi.fn(() => { mood.answered = true; }),
};
vi.mock('../../lib/retention/mood', () => ({
  isCheckInDue: () => mood.due,
  recordMood: (l: number) => mood.recordMood(l),
  dismissCheckInToday: () => { mood.dismiss(); mood.due = false; },
  hasAnsweredSharing: () => mood.answered,
  markSharingAnswered: () => mood.markAnswered(),
}));

const afterMoodRecorded = vi.fn(async (_o: unknown) => {});
vi.mock('../../lib/ai/personalNudges', () => ({ afterMoodRecorded: (o: unknown) => afterMoodRecorded(o) }));

let confirmAnswer = true;
const confirmAction = vi.fn(async (_o: unknown) => confirmAnswer);
vi.mock('../../lib/ui/confirm', () => ({ confirmAction: (o: unknown) => confirmAction(o) }));

import { MoodCheckInCard } from './MoodCheckInCard';
import { checkInReply } from '../../lib/notifications/moodCopy';

const FACES = ['Feeling rough', 'Feeling low', 'Feeling okay', 'Feeling good', 'Feeling great'];

beforeEach(() => {
  mood.due = true; mood.answered = false;
  appStateListeners.length = 0;
  state.moodToneSharing = false;
  confirmAnswer = true;
  for (const f of [mood.recordMood, mood.dismiss, mood.markAnswered, setMoodToneSharing, afterMoodRecorded, confirmAction]) f.mockClear();
});

const tap = async (getByLabelText: (l: string) => HTMLElement, label: string) => {
  await act(async () => { fireEvent.click(getByLabelText(label)); });
};

describe('MoodCheckInCard', () => {
  it('shows five labelled faces when a check-in is due', () => {
    const { getByLabelText } = render(<MoodCheckInCard />);
    for (const label of FACES) expect(getByLabelText(label)).toBeTruthy();
  });

  it('renders nothing when today is already done', () => {
    mood.due = false;
    const { container } = render(<MoodCheckInCard />);
    expect(container.textContent).toBe('');
  });

  it('asks about sharing on the first tap, records the mood, re-plans, and replies', async () => {
    const { getByLabelText, container } = render(<MoodCheckInCard />);
    await tap(getByLabelText, 'Feeling good');
    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(setMoodToneSharing).toHaveBeenCalledWith(true);
    expect(mood.markAnswered).toHaveBeenCalledTimes(1);
    expect(mood.recordMood).toHaveBeenCalledWith(4);
    expect(afterMoodRecorded).toHaveBeenCalledWith({ personalizedConsented: true, nudgesEnabled: true });
    expect(() => getByLabelText('Feeling good')).toThrow();
    expect(container.textContent).not.toBe('');
  });

  it('does not ask again once the question has been answered', async () => {
    mood.answered = true;
    const { getByLabelText } = render(<MoodCheckInCard />);
    await tap(getByLabelText, 'Feeling low');
    expect(confirmAction).not.toHaveBeenCalled();
    expect(mood.recordMood).toHaveBeenCalledWith(2);
  });

  it('keeps the mood on the phone when the person declines sharing', async () => {
    confirmAnswer = false;
    const { getByLabelText } = render(<MoodCheckInCard />);
    await tap(getByLabelText, 'Feeling rough');
    expect(setMoodToneSharing).toHaveBeenCalledWith(false);
    expect(mood.recordMood).toHaveBeenCalledWith(1);
    expect(afterMoodRecorded).toHaveBeenCalledTimes(1);
  });

  it('ignores a second tap while the first is still being handled', async () => {
    const { getByLabelText } = render(<MoodCheckInCard />);
    await act(async () => {
      fireEvent.click(getByLabelText('Feeling great'));
      fireEvent.click(getByLabelText('Feeling low'));
    });
    expect(mood.recordMood).toHaveBeenCalledTimes(1);
    expect(mood.recordMood).toHaveBeenCalledWith(5);
  });

  it('dismissing records no mood and hides the card', async () => {
    const { getByLabelText, container } = render(<MoodCheckInCard />);
    await tap(getByLabelText, 'Not now');
    expect(mood.dismiss).toHaveBeenCalledTimes(1);
    expect(mood.recordMood).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
    // A remount the same day stays hidden.
    expect(render(<MoodCheckInCard />).container.textContent).toBe('');
  });

  it('only shows a reply written for the mood that was tapped', async () => {
    const { getByLabelText, container } = render(<MoodCheckInCard />);
    await tap(getByLabelText, 'Feeling rough');
    const gentle = new Set(Array.from({ length: 200 }, (_, i) => checkInReply('gentle', () => i / 200)));
    expect([...gentle].some(r => container.textContent!.includes(r))).toBe(true);
  });

  it('asks again on a new day without being remounted', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-01T22:00:00'));
      const { getByLabelText } = render(<MoodCheckInCard />);
      await tap(getByLabelText, 'Feeling good');
      expect(() => getByLabelText('Feeling good')).toThrow();

      // Back to the foreground the same evening: the reply stays.
      act(() => { appStateListeners.forEach(l => l('active')); });
      expect(() => getByLabelText('Feeling good')).toThrow();

      // Next morning the app is still alive: the faces come back.
      vi.setSystemTime(new Date('2026-12-02T08:00:00'));
      mood.due = true;
      act(() => { appStateListeners.forEach(l => l('active')); });
      expect(getByLabelText('Feeling good')).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
});
