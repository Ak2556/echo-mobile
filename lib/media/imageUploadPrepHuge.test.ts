import { describe, expect, it, vi } from 'vitest';
import { FULL_DECODE_MAX_PIXELS, MAX_UPLOAD_EDGE, prepareDownscale, type DownscaleDeps } from './imageUploadPrep';

// 2026-12-03: two photos of 12240x12087 and 12240x12414 pixels (7.9 and 6.4 MB) were in a post. Every other
// photo is at most 1600 px on the cap, so these went up whole: the size read or the full decode failed, and
// both failures ended in "upload the original".

const EDGE = MAX_UPLOAD_EDGE.post;

function deps(over: Partial<DownscaleDeps> = {}): DownscaleDeps & { render: ReturnType<typeof vi.fn>; renderDownsampled: ReturnType<typeof vi.fn> } {
  return {
    getSize: vi.fn(async () => ({ width: 4032, height: 3024 })),
    render: vi.fn(async () => 'file:///cache/full.jpg'),
    renderDownsampled: vi.fn(async () => 'file:///cache/small.jpg'),
    ...over,
  } as never;
}

describe('prepareDownscale: the ordinary photo', () => {
  it('shrinks a camera original by decoding it whole, as before', async () => {
    const d = deps();
    expect(await prepareDownscale('file:///a.jpg', EDGE, {}, d)).toBe('file:///cache/full.jpg');
    expect(d.render).toHaveBeenCalledWith('file:///a.jpg', { crop: null, resize: { width: EDGE } });
    expect(d.renderDownsampled).not.toHaveBeenCalled();
  });

  it('leaves a photo that already fits alone', async () => {
    const d = deps({ getSize: vi.fn(async () => ({ width: 1200, height: 1600 })) });
    expect(await prepareDownscale('file:///a.jpg', EDGE, {}, d)).toBeNull();
    expect(d.render).not.toHaveBeenCalled();
    expect(d.renderDownsampled).not.toHaveBeenCalled();
  });

  it('still re-encodes a HEIC that fits', async () => {
    const d = deps({ getSize: vi.fn(async () => ({ width: 1200, height: 1600 })) });
    expect(await prepareDownscale('file:///a.heic', EDGE, {}, d)).toBe('file:///cache/full.jpg');
  });

  it('crops an avatar to its square', async () => {
    const d = deps({ getSize: vi.fn(async () => ({ width: 3024, height: 4032 })) });
    await prepareDownscale('file:///a.jpg', MAX_UPLOAD_EDGE.avatar, { square: true }, d);
    expect(d.render).toHaveBeenCalledWith('file:///a.jpg', {
      crop: { originX: 0, originY: 504, width: 3024, height: 3024 },
      resize: { width: MAX_UPLOAD_EDGE.avatar },
    });
  });
});

describe('prepareDownscale: a photo too big to decode whole', () => {
  it('goes straight to the downsampled route above the pixel limit, never trying the whole decode', async () => {
    const d = deps({ getSize: vi.fn(async () => ({ width: 12240, height: 12087 })) });
    expect(12240 * 12087).toBeGreaterThan(FULL_DECODE_MAX_PIXELS);
    expect(await prepareDownscale('file:///giant.jpg', EDGE, {}, d)).toBe('file:///cache/small.jpg');
    expect(d.render).not.toHaveBeenCalled();
    expect(d.renderDownsampled).toHaveBeenCalledWith('file:///giant.jpg', EDGE);
  });

  it('still decodes a 48 MP phone original whole, as it always has', async () => {
    const d = deps({ getSize: vi.fn(async () => ({ width: 8064, height: 6048 })) });
    expect(8064 * 6048).toBeLessThanOrEqual(FULL_DECODE_MAX_PIXELS);
    expect(await prepareDownscale('file:///a.jpg', EDGE, {}, d)).toBe('file:///cache/full.jpg');
    expect(d.renderDownsampled).not.toHaveBeenCalled();
  });

  it('takes the downsampled route when the whole decode of a smaller photo throws', async () => {
    const d = deps({
      getSize: vi.fn(async () => ({ width: 8064, height: 6048 })),
      render: vi.fn(async () => { throw new Error('decode failed'); }),
    });
    expect(await prepareDownscale('file:///a.jpg', EDGE, {}, d)).toBe('file:///cache/small.jpg');
  });

  it('takes the downsampled route when the size cannot be read, without guessing a resize', async () => {
    const d = deps({ getSize: vi.fn(async () => { throw new Error('Failed to get size'); }) });
    expect(await prepareDownscale('file:///giant.jpg', EDGE, {}, d)).toBe('file:///cache/small.jpg');
    expect(d.render).not.toHaveBeenCalled();
  });

  it('treats a downsampled route that throws like one that returns nothing', async () => {
    const d = deps({
      getSize: vi.fn(async () => { throw new Error('Failed to get size'); }),
      renderDownsampled: vi.fn(async () => { throw new Error('boom'); }),
    });
    expect(await prepareDownscale('file:///a.jpg', EDGE, {}, d)).toBeNull();
  });

  // The post must never fail because of this: the worst case is what every failure did before, upload the original.
  it('gives up with null, never a throw, when neither route can shrink a huge photo', async () => {
    const d = deps({
      getSize: vi.fn(async () => ({ width: 12240, height: 12087 })),
      renderDownsampled: vi.fn(async () => null),
    });
    expect(await prepareDownscale('file:///giant.jpg', EDGE, {}, d)).toBeNull();
  });

  it('gives up with null when a photo cannot be shrunk and its size was never read', async () => {
    const d = deps({
      getSize: vi.fn(async () => { throw new Error('Failed to get size'); }),
      renderDownsampled: vi.fn(async () => null),
    });
    expect(await prepareDownscale('file:///a.jpg', EDGE, {}, d)).toBeNull();
  });

  it('gives up with null when both routes fail on a mid-size photo', async () => {
    const d = deps({
      getSize: vi.fn(async () => ({ width: 3000, height: 4000 })),
      render: vi.fn(async () => { throw new Error('encoder failed'); }),
      renderDownsampled: vi.fn(async () => null),
    });
    expect(await prepareDownscale('file:///a.jpg', EDGE, {}, d)).toBeNull();
  });
});
