import { describe, expect, it } from 'vitest';
import { mixedMediaItems, orderedMediaUrls, splitMediaByKind } from './postMedia';

const photo = (n: number) => `https://cdn.invalid/p${n}.jpg`;
const video = 'https://cdn.invalid/v.mp4';

describe('mixedMediaItems', () => {
  it('lists photos and a video in order when a post holds both', () => {
    expect(mixedMediaItems([photo(0), photo(1), video])).toEqual([
      { kind: 'photo', uri: photo(0) },
      { kind: 'photo', uri: photo(1) },
      { kind: 'video', uri: video },
    ]);
  });

  it('keeps the order it was stored in, wherever the video sits', () => {
    expect(mixedMediaItems([video, photo(0)])?.map(i => i.kind)).toEqual(['video', 'photo']);
  });

  it('is undefined for photos alone, a video alone, or nothing', () => {
    // Those posts keep their own layouts; the new one is only for the mix.
    expect(mixedMediaItems([photo(0), photo(1)])).toBeUndefined();
    expect(mixedMediaItems([video])).toBeUndefined();
    expect(mixedMediaItems([])).toBeUndefined();
    expect(mixedMediaItems(undefined)).toBeUndefined();
    expect(mixedMediaItems(null)).toBeUndefined();
  });

  it('tells a video by its extension, including a query string', () => {
    expect(mixedMediaItems([photo(0), 'https://cdn.invalid/v.mov?sig=1'])?.[1].kind).toBe('video');
    expect(mixedMediaItems([photo(0), 'https://cdn.invalid/v.webm'])?.[1].kind).toBe('video');
  });
});

describe('orderedMediaUrls', () => {
  it('puts the video after the photos so photo positions do not move', () => {
    expect(orderedMediaUrls([photo(0), photo(1)], video)).toEqual([photo(0), photo(1), video]);
  });

  it('is just the photos when there is no video', () => {
    expect(orderedMediaUrls([photo(0)], undefined)).toEqual([photo(0)]);
    expect(orderedMediaUrls([photo(0)], '')).toEqual([photo(0)]);
  });
});

describe('splitMediaByKind', () => {
  it('uses the recorded kinds when the post carries them', () => {
    // A local file URI from a picker can be extensionless, so the kind is recorded.
    const urls = ['file:///a', 'file:///b', 'file:///c'];
    expect(splitMediaByKind(urls, ['photo', 'photo', 'video'])).toEqual({
      photos: ['file:///a', 'file:///b'],
      videos: ['file:///c'],
    });
  });

  it('falls back to the extension when no kinds were recorded', () => {
    expect(splitMediaByKind(['file:///a.jpg', 'file:///b.mp4'])).toEqual({
      photos: ['file:///a.jpg'],
      videos: ['file:///b.mp4'],
    });
  });
});
