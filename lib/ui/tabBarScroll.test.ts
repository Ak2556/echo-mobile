import { describe, expect, it } from 'vitest';
import {
  COLLAPSE_AFTER, COLLAPSE_FROM, EXPAND_AFTER, START_TRACK, TOP_ZONE, trackScroll, type ScrollTrack,
} from './tabBarScroll';

/** Feed the offsets one after another, as a list reports them. */
function run(offsets: number[], from: ScrollTrack = START_TRACK): ScrollTrack {
  return offsets.reduce(trackScroll, from);
}

/** Read well down the feed, then turned back a little: the pill is open, part-way down. */
const OPEN_MID_FEED = run([40, 300, 280]);

describe('trackScroll', () => {
  it('starts whole', () => {
    expect(START_TRACK.collapsed).toBe(false);
    expect(OPEN_MID_FEED.collapsed).toBe(false);
  });

  it('shrinks once the feed has been read down far enough, and not before', () => {
    expect(run([290, 280 + COLLAPSE_AFTER - 1], OPEN_MID_FEED).collapsed).toBe(false);
    expect(run([290, 280 + COLLAPSE_AFTER], OPEN_MID_FEED).collapsed).toBe(true);
  });

  it('does not shrink before the feed has left the top, however far the run', () => {
    expect(run([40, 60, COLLAPSE_FROM - 1]).collapsed).toBe(false);
    expect(run([40, 60, COLLAPSE_FROM]).collapsed).toBe(true);
  });

  it('opens again after a short turn back up', () => {
    const shrunk = run([60, 200, 400]);
    expect(shrunk.collapsed).toBe(true);
    expect(run([400 - EXPAND_AFTER + 1], shrunk).collapsed).toBe(true);
    expect(run([400 - EXPAND_AFTER], shrunk).collapsed).toBe(false);
  });

  it('counts a turn back from where it turned, over several events', () => {
    const shrunk = run([60, 200, 400]);
    // 5 + 5 + 5 up is 15 >= EXPAND_AFTER
    expect(run([395, 390], shrunk).collapsed).toBe(true);
    expect(run([395, 390, 385], shrunk).collapsed).toBe(false);
  });

  it('is not made to flicker by jitter at the end of a flick', () => {
    const shrunk = run([60, 200, 400]);
    const jittery = run([404, 401, 405, 402, 406, 403], shrunk);
    expect(jittery.collapsed).toBe(true);
    const jitteryOpen = run([284, 281, 285, 282, 286, 283], OPEN_MID_FEED);
    expect(jitteryOpen.collapsed).toBe(false);
  });

  it('is always whole at the top, and above it while the list rubber-bands', () => {
    const shrunk = run([60, 200, 400]);
    expect(run([TOP_ZONE], shrunk).collapsed).toBe(false);
    expect(run([0], shrunk).collapsed).toBe(false);
    expect(run([-30], shrunk).collapsed).toBe(false);
  });

  it('takes a pull to refresh as a return to the top', () => {
    const shrunk = run([60, 200, 400, 600]);
    const refreshed = run([300, 100, 20, -60, -20, 0], shrunk);
    expect(refreshed.collapsed).toBe(false);
    // and it can shrink again afterwards
    expect(run([60, 140, 200], refreshed).collapsed).toBe(true);
  });

  it('ignores an offset that is not a number', () => {
    const shrunk = run([60, 200, 400]);
    expect(trackScroll(shrunk, Number.NaN)).toBe(shrunk);
    expect(trackScroll(shrunk, Number.POSITIVE_INFINITY)).toBe(shrunk);
  });

  it('ignores a repeated offset', () => {
    const t = run([60, 200]);
    expect(trackScroll(t, 200)).toBe(t);
  });
});
