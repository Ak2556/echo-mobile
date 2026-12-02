import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useDwellView, resetDwellViews, VIEW_DWELL_MS } from './useDwellView';

// A Reverb video was never counted as viewed unless the viewer also liked it or
// tapped through: only a feed-card tap wrote a view. A video counts once it has
// been the one on screen long enough to have been watched.
describe('useDwellView', () => {
  beforeEach(() => { vi.useFakeTimers(); resetDwellViews(); });
  afterEach(() => { vi.useRealTimers(); });

  it('records a view once the card has been on screen for the dwell time', () => {
    const record = vi.fn();
    renderHook(() => useDwellView('echo-1', true, record));
    vi.advanceTimersByTime(VIEW_DWELL_MS - 1);
    expect(record).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(record).toHaveBeenCalledExactlyOnceWith('echo-1');
  });

  it('records nothing for a card that is not the active one', () => {
    const record = vi.fn();
    renderHook(() => useDwellView('echo-1', false, record));
    vi.advanceTimersByTime(VIEW_DWELL_MS * 5);
    expect(record).not.toHaveBeenCalled();
  });

  it('records nothing when the viewer scrolls past before the dwell time', () => {
    const record = vi.fn();
    const { rerender } = renderHook(({ active }) => useDwellView('echo-1', active, record), {
      initialProps: { active: true },
    });
    vi.advanceTimersByTime(VIEW_DWELL_MS - 500);
    rerender({ active: false });
    vi.advanceTimersByTime(VIEW_DWELL_MS * 5);
    expect(record).not.toHaveBeenCalled();
  });

  it('records nothing when the card unmounts before the dwell time', () => {
    const record = vi.fn();
    const { unmount } = renderHook(() => useDwellView('echo-1', true, record));
    vi.advanceTimersByTime(VIEW_DWELL_MS - 500);
    unmount();
    vi.advanceTimersByTime(VIEW_DWELL_MS * 5);
    expect(record).not.toHaveBeenCalled();
  });

  it('counts a video once per session however often it is scrolled back to', () => {
    const record = vi.fn();
    const { rerender } = renderHook(({ active }) => useDwellView('echo-1', active, record), {
      initialProps: { active: true },
    });
    vi.advanceTimersByTime(VIEW_DWELL_MS);
    rerender({ active: false });
    rerender({ active: true });
    vi.advanceTimersByTime(VIEW_DWELL_MS * 3);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('keeps its clock running across re-renders that pass new callbacks', () => {
    const record = vi.fn();
    const { rerender } = renderHook(() => useDwellView('echo-1', true, id => record(id), { isForeground: () => true }));
    vi.advanceTimersByTime(VIEW_DWELL_MS - 500);
    rerender();
    rerender();
    vi.advanceTimersByTime(500);
    expect(record).toHaveBeenCalledExactlyOnceWith('echo-1');
  });

  it('counts different videos separately', () => {
    const record = vi.fn();
    renderHook(() => useDwellView('echo-1', true, record));
    renderHook(() => useDwellView('echo-2', true, record));
    vi.advanceTimersByTime(VIEW_DWELL_MS);
    expect(record.mock.calls.map(c => c[0]).sort()).toEqual(['echo-1', 'echo-2']);
  });

  it('does not count time spent with the app in the background', () => {
    const record = vi.fn();
    renderHook(() => useDwellView('echo-1', true, record, { isForeground: () => false }));
    vi.advanceTimersByTime(VIEW_DWELL_MS * 3);
    expect(record).not.toHaveBeenCalled();
  });
});
