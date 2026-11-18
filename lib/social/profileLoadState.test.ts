import { describe, expect, it } from 'vitest';
import { profileLoadState } from './profileLoadState';

describe('profileLoadState', () => {
  it('is loading, not zero, while the first answer is in flight', () => {
    expect(profileLoadState(true, undefined, false)).toBe('loading');
  });

  it('is failed, not "you have no posts", when the request failed with nothing cached', () => {
    expect(profileLoadState(true, undefined, true)).toBe('failed');
  });

  it('keeps showing a cached answer while a refetch fails', () => {
    expect(profileLoadState(true, { user: {}, echoes: [] }, true)).toBe('ready');
  });

  it('treats "no such profile" (null) as a real answer', () => {
    expect(profileLoadState(true, null, false)).toBe('ready');
  });

  it('is always ready in local mode, where there is nothing to fetch', () => {
    expect(profileLoadState(false, undefined, false)).toBe('ready');
  });
});
