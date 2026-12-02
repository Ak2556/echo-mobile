import { describe, expect, it } from 'vitest';
import { PHOTO_RETRY_DELAYS_MS, photoRetryDelay } from './photoRetry';

describe('photoRetryDelay', () => {
  it('waits longer after each failure, starting short', () => {
    // A signal that comes back is usually back within seconds, so the first retry is quick; later ones
    // leave a worse connection room to recover and cost less battery than hammering it.
    const waits = [0, 1, 2, 3].map(n => photoRetryDelay(n));
    expect(waits).toEqual([...PHOTO_RETRY_DELAYS_MS]);
    expect(waits[0]!).toBeLessThanOrEqual(2000);
    for (let i = 1; i < waits.length; i++) expect(waits[i]!).toBeGreaterThan(waits[i - 1]!);
  });

  it('stops after the last quiet retry, so the tile can ask the person instead', () => {
    expect(photoRetryDelay(PHOTO_RETRY_DELAYS_MS.length)).toBeNull();
    expect(photoRetryDelay(99)).toBeNull();
  });

  it('does not invent a wait for a count that is not one', () => {
    expect(photoRetryDelay(-1)).toBeNull();
    expect(photoRetryDelay(1.5)).toBeNull();
    expect(photoRetryDelay(Number.NaN)).toBeNull();
  });

  it('takes its own schedule, so the policy can be tested short', () => {
    expect(photoRetryDelay(0, [10])).toBe(10);
    expect(photoRetryDelay(1, [10])).toBeNull();
  });

  it('keeps the quiet retries to well under a minute in all', () => {
    // The last wait is the longest; past a minute a person has scrolled on or given up on the post.
    expect(PHOTO_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0)).toBeLessThan(60_000);
  });
});
