import { describe, expect, it } from 'vitest';
import { isPhotoCarousel, pageIndexFromOffset, shouldLoadPage } from './carouselPage';

describe('shouldLoadPage', () => {
  const loaded = (page: number, count: number, reach?: number) =>
    Array.from({ length: count }, (_, i) => i).filter(i => shouldLoadPage(i, page, count, reach));

  // A post of six photos used to start six downloads at once, and the photo in view waited
  // for all of them. Now it is the page in view and the one either side.
  it('loads the page in view and one either side, and nothing else', () => {
    expect(loaded(0, 6)).toEqual([0, 1]);
    expect(loaded(2, 6)).toEqual([1, 2, 3]);
    expect(loaded(5, 6)).toEqual([4, 5]);
  });

  it('loads every page of a short post', () => {
    expect(loaded(0, 2)).toEqual([0, 1]);
    expect(loaded(1, 3)).toEqual([0, 1, 2]);
  });

  it('can be told to reach further', () => {
    expect(loaded(0, 6, 3)).toEqual([0, 1, 2, 3]);
    expect(loaded(0, 6, 0)).toEqual([0]);
  });

  it('treats a page that is not known yet as the first, and loads nothing for an empty post', () => {
    expect(loaded(Number.NaN, 6)).toEqual([0, 1]);
    expect(loaded(-3, 6)).toEqual([0, 1]);
    expect(loaded(40, 6)).toEqual([4, 5]);
    expect(shouldLoadPage(0, 0, 0)).toBe(false);
  });
});

describe('pageIndexFromOffset', () => {
  it('is the page nearest to where the scroll came to rest', () => {
    expect(pageIndexFromOffset(0, 400, 4)).toBe(0);
    expect(pageIndexFromOffset(199, 400, 4)).toBe(0);
    expect(pageIndexFromOffset(200, 400, 4)).toBe(1);
    expect(pageIndexFromOffset(800, 400, 4)).toBe(2);
    expect(pageIndexFromOffset(1200, 400, 4)).toBe(3);
  });

  it('stays in range when the list is dragged past either end', () => {
    expect(pageIndexFromOffset(-60, 400, 4)).toBe(0);
    expect(pageIndexFromOffset(1500, 400, 4)).toBe(3);
  });

  it('is the first page before the width is known', () => {
    expect(pageIndexFromOffset(300, 0, 4)).toBe(0);
    expect(pageIndexFromOffset(Number.NaN, 400, 4)).toBe(0);
    expect(pageIndexFromOffset(300, 400, 0)).toBe(0);
  });
});

describe('isPhotoCarousel', () => {
  // A single photo keeps its own frame and the zoom hint; two or more are
  // pages you swipe through, not a collage laid out by how many there are.
  it('is false for one photo and true from two up', () => {
    expect(isPhotoCarousel(0)).toBe(false);
    expect(isPhotoCarousel(1)).toBe(false);
    expect(isPhotoCarousel(2)).toBe(true);
    expect(isPhotoCarousel(6)).toBe(true);
    expect(isPhotoCarousel(12)).toBe(true);
  });
});
