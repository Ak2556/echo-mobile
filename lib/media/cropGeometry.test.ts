import { describe, expect, it } from 'vitest';
import {
  boxOverlapsImage, clampCropRect, containFit, resizeRect, screenRectToImageCrop, NO_TRANSFORM,
  CROP_INSET, coversWholeImage, insetArea, moveRectInside, resizeRectInside,
} from './cropGeometry';

// A 4000×3000 photo shown in a 300×400 preview: it fits by width, so there are
// letterbox bars top and bottom.
const IMAGE = { width: 4000, height: 3000 };
const BOX = { width: 300, height: 400 };

describe('containFit', () => {
  it('fits by the tighter axis and centres the remainder', () => {
    const fit = containFit(BOX, IMAGE);
    expect(fit.scale).toBeCloseTo(300 / 4000);
    expect(fit.width).toBeCloseTo(300);
    expect(fit.height).toBeCloseTo(225);
    expect(fit.x).toBeCloseTo(0);
    expect(fit.y).toBeCloseTo((400 - 225) / 2);
  });

  it('survives a box that has not been laid out yet', () => {
    // onLayout has not fired on first render, and dividing by zero here would
    // put NaN into a crop rectangle.
    expect(containFit({ width: 0, height: 0 }, IMAGE).width).toBe(0);
    expect(containFit(BOX, { width: 0, height: 0 }).width).toBe(0);
  });
});

describe('screenRectToImageCrop', () => {
  it('maps the whole drawn image back to the whole image', () => {
    const fit = containFit(BOX, IMAGE);
    const crop = screenRectToImageCrop(
      { x: fit.x, y: fit.y, width: fit.width, height: fit.height },
      BOX, IMAGE,
    );
    expect(crop).toEqual({ x: 0, y: 0, width: 4000, height: 3000 });
  });

  it('maps a centre square to the middle of the image', () => {
    const fit = containFit(BOX, IMAGE);
    // A 150×150 box centred on the drawn image.
    const crop = screenRectToImageCrop(
      { x: fit.x + 75, y: fit.y + 37.5, width: 150, height: 150 },
      BOX, IMAGE,
    );
    expect(crop.width).toBe(2000);
    expect(crop.height).toBe(2000);
    expect(crop.x).toBe(1000);
    expect(crop.y).toBe(500);
  });

  it('accounts for the letterbox rather than treating the box as the image', () => {
    // The top-left of the *box* is above the picture. Ignoring fit.y would
    // return a negative origin and crop the wrong band of the photo.
    const crop = screenRectToImageCrop({ x: 0, y: 0, width: 150, height: 150 }, BOX, IMAGE);
    expect(crop.y).toBe(0);
    expect(crop.x).toBe(0);
  });

  it('undoes a pinch zoom', () => {
    const fit = containFit(BOX, IMAGE);
    // Zoomed 2× about the centre: the same on-screen box now covers half as
    // much of the photo in each direction.
    const rect = { x: fit.x + 75, y: fit.y + 37.5, width: 150, height: 150 };
    const plain = screenRectToImageCrop(rect, BOX, IMAGE, NO_TRANSFORM);
    const zoomed = screenRectToImageCrop(rect, BOX, IMAGE, { zoom: 2, translateX: 0, translateY: 0 });

    expect(zoomed.width).toBeCloseTo(plain.width / 2, -1);
    expect(zoomed.height).toBeCloseTo(plain.height / 2, -1);
  });

  it('undoes a drag', () => {
    const fit = containFit(BOX, IMAGE);
    const rect = { x: fit.x + 75, y: fit.y + 37.5, width: 100, height: 100 };
    const still = screenRectToImageCrop(rect, BOX, IMAGE, NO_TRANSFORM);
    // Dragging the image right means the same box now sits over pixels further
    // left in the photo.
    const dragged = screenRectToImageCrop(rect, BOX, IMAGE, { zoom: 1, translateX: 40, translateY: 0 });
    expect(dragged.x).toBeLessThan(still.x);
  });

  it('never returns a crop outside the image', () => {
    const crop = screenRectToImageCrop(
      { x: -500, y: -500, width: 5000, height: 5000 }, BOX, IMAGE,
    );
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.width).toBeLessThanOrEqual(IMAGE.width);
    expect(crop.y + crop.height).toBeLessThanOrEqual(IMAGE.height);
  });

  it('never returns an empty crop', () => {
    // expo-image-manipulator throws on a zero-size crop, and a thrown error
    // reads to the user as "the crop button does nothing".
    const crop = screenRectToImageCrop({ x: 10, y: 10, width: 0, height: 0 }, BOX, IMAGE);
    expect(crop.width).toBeGreaterThan(0);
    expect(crop.height).toBeGreaterThan(0);
  });
});

describe('clampCropRect', () => {
  const bounds = { x: 0, y: 87.5, width: 300, height: 225 };

  it('keeps the box inside the picture', () => {
    const r = clampCropRect({ x: -50, y: 0, width: 100, height: 100 }, bounds);
    expect(r.x).toBeGreaterThanOrEqual(bounds.x);
    expect(r.y).toBeGreaterThanOrEqual(bounds.y);
    expect(r.x + r.width).toBeLessThanOrEqual(bounds.x + bounds.width + 0.001);
    expect(r.y + r.height).toBeLessThanOrEqual(bounds.y + bounds.height + 0.001);
  });

  it('refuses to shrink below a grabbable size', () => {
    const r = clampCropRect({ x: 10, y: 100, width: 2, height: 2 }, bounds, 48);
    expect(r.width).toBeGreaterThanOrEqual(48);
    expect(r.height).toBeGreaterThanOrEqual(48);
  });

  it('holds a locked aspect ratio', () => {
    const r = clampCropRect({ x: 0, y: 100, width: 200, height: 100 }, bounds, 48, 1);
    expect(r.width).toBeCloseTo(r.height);
  });

  it('does not let a locked ratio push the box out of the picture', () => {
    const r = clampCropRect({ x: 0, y: 100, width: 400, height: 400 }, bounds, 48, 1);
    expect(r.width).toBeLessThanOrEqual(bounds.width);
    expect(r.height).toBeLessThanOrEqual(bounds.height);
  });
});

describe('resizeRect', () => {
  const area = { width: 300, height: 400 };
  const start = { x: 50, y: 100, width: 200, height: 200 };

  it('an edge moves alone', () => {
    expect(resizeRect(start, 20, 99, { left: true }, area)).toEqual({ x: 70, y: 100, width: 180, height: 200 });
    expect(resizeRect(start, 99, -30, { top: true }, area)).toEqual({ x: 50, y: 70, width: 200, height: 230 });
    expect(resizeRect(start, 20, 0, { right: true }, area)).toEqual({ x: 50, y: 100, width: 220, height: 200 });
    expect(resizeRect(start, 0, 40, { bottom: true }, area)).toEqual({ x: 50, y: 100, width: 200, height: 240 });
  });

  it('a corner moves its two edges', () => {
    expect(resizeRect(start, -10, -20, { left: true, top: true }, area)).toEqual({ x: 40, y: 80, width: 210, height: 220 });
  });

  it('stops at the minimum size instead of sliding along with the finger', () => {
    const r = resizeRect(start, 500, 500, { left: true, top: true }, area, 56);
    expect(r.width).toBe(56);
    expect(r.height).toBe(56);
    expect(r.x + r.width).toBe(250); // the right edge never moved
    expect(r.y + r.height).toBe(300);
  });

  it('stays inside the preview', () => {
    expect(resizeRect(start, -999, -999, { left: true, top: true }, area)).toEqual({ x: 0, y: 0, width: 250, height: 300 });
    expect(resizeRect(start, 999, 999, { right: true, bottom: true }, area)).toEqual({ x: 50, y: 100, width: 250, height: 300 });
  });
});

// On a device, a drag that began on the knob of a box flush against the screen edge did nothing: half of
// the 44 pt touch target had been pushed back inside the area, and on the left and right edges the rest
// lay in the strip the system keeps for its Back swipe. The photo and the box now sit inside an inset.
describe('the crop inset', () => {
  const area = { width: 360, height: 700 };
  const start = { x: 100, y: 200, width: 120, height: 150 };
  const HALF_TARGET = 44 / 2;

  it('is wider than half a touch target, so no handle has to be pushed in from where it is drawn', () => {
    expect(CROP_INSET).toBeGreaterThan(HALF_TARGET);
  });

  it('leaves the area less the inset on every side, and never an empty one', () => {
    expect(insetArea(area, CROP_INSET)).toEqual({ width: 360 - 2 * CROP_INSET, height: 700 - 2 * CROP_INSET });
    expect(insetArea({ width: 10, height: 10 }, CROP_INSET)).toEqual({ width: 1, height: 1 });
  });

  it('keeps a box that is dragged anywhere inside the inset', () => {
    const up = moveRectInside(start, -999, -999, area, CROP_INSET);
    expect(up.x).toBe(CROP_INSET);
    expect(up.y).toBe(CROP_INSET);
    const down = moveRectInside(start, 999, 999, area, CROP_INSET);
    expect(down.x + down.width).toBe(area.width - CROP_INSET);
    expect(down.y + down.height).toBe(area.height - CROP_INSET);
    expect(down.width).toBe(start.width);
    expect(down.height).toBe(start.height);
  });

  it('keeps a box that is resized from any corner inside the inset', () => {
    const grown = resizeRectInside(start, 999, 999, { right: true, bottom: true }, area, 56, CROP_INSET);
    expect(grown.x).toBe(start.x);
    expect(grown.x + grown.width).toBe(area.width - CROP_INSET);
    expect(grown.y + grown.height).toBe(area.height - CROP_INSET);

    const pulled = resizeRectInside(start, -999, -999, { left: true, top: true }, area, 56, CROP_INSET);
    expect(pulled.x).toBe(CROP_INSET);
    expect(pulled.y).toBe(CROP_INSET);
    expect(pulled.x + pulled.width).toBe(start.x + start.width); // the far edges did not move
    expect(pulled.y + pulled.height).toBe(start.y + start.height);
  });

  it('moves one edge alone, as resizeRect does', () => {
    const r = resizeRectInside(start, 20, 99, { left: true }, area, 56, CROP_INSET);
    expect(r).toEqual({ x: 120, y: 200, width: 100, height: 150 });
  });

  it('still stops at the minimum size', () => {
    const r = resizeRectInside(start, 500, 500, { left: true, top: true }, area, 56, CROP_INSET);
    expect(r.width).toBe(56);
    expect(r.height).toBe(56);
    expect(r.x + r.width).toBe(start.x + start.width);
    expect(r.y + r.height).toBe(start.y + start.height);
  });

  it('maps the inset-relative rectangle back to the same pixels as a box with no inset', () => {
    // The surface fits the photo inside the inset area and reports the rectangle and that area, both
    // relative to the inset's corner, so the saved crop is the one framed.
    const image = { width: 3000, height: 4000 };
    const inner = insetArea(area, CROP_INSET);
    const fit = containFit(inner, image);
    const framed = { x: CROP_INSET + fit.x, y: CROP_INSET + fit.y, width: fit.width, height: fit.height };
    const crop = screenRectToImageCrop(
      { x: framed.x - CROP_INSET, y: framed.y - CROP_INSET, width: framed.width, height: framed.height },
      inner, image,
    );
    expect(crop).toEqual({ x: 0, y: 0, width: 3000, height: 4000 });
  });
});

// With the crop open whenever the Crop tab is, most Done presses arrive with the box untouched. Applying
// that re-encodes the photo for nothing, and each re-encode costs a little quality.
describe('coversWholeImage', () => {
  const image = { width: 3000, height: 4000 };

  it('is true for a crop of the whole image', () => {
    expect(coversWholeImage({ x: 0, y: 0, width: 3000, height: 4000 }, image)).toBe(true);
  });

  it('forgives the rounding of the box edges, a pixel or two', () => {
    expect(coversWholeImage({ x: 1, y: 2, width: 2998, height: 3997 }, image)).toBe(true);
  });

  it('is false once any edge has moved in by more than that', () => {
    expect(coversWholeImage({ x: 5, y: 0, width: 2995, height: 4000 }, image)).toBe(false);
    expect(coversWholeImage({ x: 0, y: 5, width: 3000, height: 3995 }, image)).toBe(false);
    expect(coversWholeImage({ x: 0, y: 0, width: 2990, height: 4000 }, image)).toBe(false);
    expect(coversWholeImage({ x: 0, y: 0, width: 3000, height: 3990 }, image)).toBe(false);
  });

  it('is false for a real crop, such as a centre square', () => {
    expect(coversWholeImage({ x: 0, y: 500, width: 3000, height: 3000 }, image)).toBe(false);
  });

  it('can be told a different tolerance', () => {
    expect(coversWholeImage({ x: 5, y: 0, width: 2995, height: 4000 }, image, 6)).toBe(true);
    expect(coversWholeImage({ x: 1, y: 0, width: 2999, height: 4000 }, image, 0)).toBe(false);
  });
});

describe('boxOverlapsImage', () => {
  // IMAGE in BOX: drawn 300×225 at y 87.5, so there is a bar 87.5 high above the photo and one below it.
  const fit = containFit(BOX, IMAGE);

  it('is true for a box over the photo, whole or part', () => {
    expect(boxOverlapsImage({ x: fit.x, y: fit.y, width: fit.width, height: fit.height }, BOX, IMAGE)).toBe(true);
    expect(boxOverlapsImage({ x: 100, y: 150, width: 80, height: 80 }, BOX, IMAGE)).toBe(true);
  });

  it('is true for a box that hangs over the photo\'s edge: it crops what is under it', () => {
    expect(boxOverlapsImage({ x: 0, y: 40, width: 100, height: 100 }, BOX, IMAGE)).toBe(true);
  });

  it('is false for a box wholly in a letterbox bar', () => {
    // Without this the crop is a one-pixel strip, because the result has to lie inside the photo.
    const inTopBar = { x: 100, y: 10, width: 80, height: 60 };
    expect(boxOverlapsImage(inTopBar, BOX, IMAGE)).toBe(false);
    expect(screenRectToImageCrop(inTopBar, BOX, IMAGE).height).toBe(1);
    expect(boxOverlapsImage({ x: 100, y: 330, width: 80, height: 60 }, BOX, IMAGE)).toBe(false);
  });

  it('follows the photo when it is panned away from the box', () => {
    const middle = { x: 100, y: 150, width: 80, height: 80 };
    expect(boxOverlapsImage(middle, BOX, IMAGE, { zoom: 1, translateX: 0, translateY: 0 })).toBe(true);
    // Dragged 250 right, the photo has left the box behind.
    expect(boxOverlapsImage(middle, BOX, IMAGE, { zoom: 1, translateX: 250, translateY: 0 })).toBe(false);
  });

  it('is true when there is nothing to measure against, so the whole-image answer stands', () => {
    expect(boxOverlapsImage({ x: 0, y: 0, width: 10, height: 10 }, { width: 0, height: 0 }, IMAGE)).toBe(true);
  });
});
