import { describe, expect, it } from 'vitest';
import { isPhotoCarousel, pageIndexFromOffset } from './carouselPage';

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
