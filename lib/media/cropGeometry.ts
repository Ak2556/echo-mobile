/**
 * Turning a crop rectangle drawn on screen into a pixel rectangle in the image.
 *
 * The editor shows the photo with contentFit="contain" inside a preview box, so
 * the picture is letterboxed: there are bars on two sides and the picture is
 * scaled down to fit. On top of that the person can pinch and drag the image
 * behind the crop box. Every one of those has to be undone to say which pixels
 * they actually selected, and getting it slightly wrong crops slightly the
 * wrong thing — which looks like the editor is broken rather than misaligned.
 *
 * Kept pure so the arithmetic can be tested without a device.
 */

export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }

/** How the image sits inside the preview box under contentFit="contain". */
export interface ContainFit {
  /** Screen pixels per image pixel. */
  scale: number;
  /** Top-left of the drawn image, in box coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export function containFit(box: Size, image: Size): ContainFit {
  if (box.width <= 0 || box.height <= 0 || image.width <= 0 || image.height <= 0) {
    return { scale: 1, x: 0, y: 0, width: 0, height: 0 };
  }
  const scale = Math.min(box.width / image.width, box.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return {
    scale,
    x: (box.width - width) / 2,
    y: (box.height - height) / 2,
    width,
    height,
  };
}

/** The pinch-and-drag the viewer applied to the image behind the crop box. */
export interface ViewTransform {
  /** 1 = not zoomed. */
  zoom: number;
  /** Screen-space translation, applied about the centre of the box. */
  translateX: number;
  translateY: number;
}

export const NO_TRANSFORM: ViewTransform = { zoom: 1, translateX: 0, translateY: 0 };

/** The edges of a crop box in image pixels, before they are held to the image: they can lie outside it. */
interface ImageEdges { left: number; top: number; right: number; bottom: number }

function boxInImagePixels(rect: Rect, box: Size, image: Size, view: ViewTransform): ImageEdges | null {
  const fit = containFit(box, image);
  if (fit.width === 0) return null;

  // Undo the pinch-zoom, which scales about the centre of the box.
  const cx = box.width / 2;
  const cy = box.height / 2;
  const zoom = view.zoom > 0 ? view.zoom : 1;

  const unzoom = (px: number, py: number) => ({
    x: (px - cx - view.translateX) / zoom + cx,
    y: (py - cy - view.translateY) / zoom + cy,
  });

  const topLeft = unzoom(rect.x, rect.y);
  const bottomRight = unzoom(rect.x + rect.width, rect.y + rect.height);

  // Then undo the letterbox and the contain scale.
  const toImage = (p: { x: number; y: number }) => ({
    x: (p.x - fit.x) / fit.scale,
    y: (p.y - fit.y) / fit.scale,
  });

  const a = toImage(topLeft);
  const b = toImage(bottomRight);
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

/**
 * Map a crop rectangle in box coordinates to a crop in image pixels.
 *
 * The result is clamped to the image and always at least one pixel, because
 * expo-image-manipulator throws on a zero or out-of-bounds crop and a thrown
 * error here reads to the user as "the crop button does nothing" — which is
 * exactly the complaint this feature exists to answer.
 */
export function screenRectToImageCrop(
  rect: Rect,
  box: Size,
  image: Size,
  view: ViewTransform = NO_TRANSFORM,
): Rect {
  const edges = boxInImagePixels(rect, box, image, view);
  if (!edges) return { x: 0, y: 0, width: image.width, height: image.height };

  const left = Math.round(Math.max(0, edges.left));
  const top = Math.round(Math.max(0, edges.top));
  const right = Math.round(Math.min(image.width, edges.right));
  const bottom = Math.round(Math.min(image.height, edges.bottom));

  return {
    x: Math.min(left, image.width - 1),
    y: Math.min(top, image.height - 1),
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

/**
 * Whether any of the photo is under the crop box.
 *
 * The box is held inside the crop area, not inside the photo, and the photo can be panned: a box can sit
 * wholly over a letterbox bar or beyond the photo's edge. `screenRectToImageCrop` still answers with a
 * one-pixel strip then (it has to answer with something inside the image), and cropping to that would
 * leave the person a sliver of their photo. Any overlap at all counts as framing something: a box that
 * only grazes the photo's edge is the person's own choice, however thin.
 */
export function boxOverlapsImage(rect: Rect, box: Size, image: Size, view: ViewTransform = NO_TRANSFORM): boolean {
  const edges = boxInImagePixels(rect, box, image, view);
  if (!edges) return true; // nothing to measure against: leave it to screenRectToImageCrop's whole-image answer
  return edges.right > 0 && edges.left < image.width && edges.bottom > 0 && edges.top < image.height;
}

/**
 * Clamp a crop rectangle to the drawn image and to a minimum size, keeping an
 * aspect ratio if one is locked. Used while a handle is being dragged.
 */
export function clampCropRect(
  rect: Rect,
  bounds: Rect,
  minSize = 48,
  aspect?: number,
): Rect {
  let width = Math.max(minSize, rect.width);
  let height = Math.max(minSize, rect.height);

  if (aspect && aspect > 0) {
    // Honour the ratio, shrinking the longer side rather than growing past the
    // image and being clamped into a different shape a moment later.
    if (width / height > aspect) width = height * aspect;
    else height = width / aspect;
  }

  width = Math.min(width, bounds.width);
  height = Math.min(height, bounds.height);

  const x = Math.min(Math.max(rect.x, bounds.x), bounds.x + bounds.width - width);
  const y = Math.min(Math.max(rect.y, bounds.y), bounds.y + bounds.height - height);

  return { x, y, width, height };
}

/** Which edges of the crop box a handle drags. A corner drags two, an edge handle one. */
export interface CropEdges { left?: boolean; top?: boolean; right?: boolean; bottom?: boolean }

/**
 * The crop box after dragging some of its edges by (dx, dy) from where the drag began.
 *
 * Each edge is clamped on its own, to the preview and to the minimum size against the opposite edge, so a
 * box shrunk to its minimum stops there instead of sliding along with the finger, and a drag that
 * overshoots the preview leaves the other edges where they were.
 */
export function resizeRect(start: Rect, dx: number, dy: number, edges: CropEdges, bounds: Size, minSize = 56): Rect {
  'worklet';
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  const min = Math.min(minSize, bounds.width, bounds.height);

  if (edges.left) left = Math.min(Math.max(start.x + dx, 0), right - min);
  if (edges.right) right = Math.max(Math.min(start.x + start.width + dx, bounds.width), left + min);
  if (edges.top) top = Math.min(Math.max(start.y + dy, 0), bottom - min);
  if (edges.bottom) bottom = Math.max(Math.min(start.y + start.height + dy, bounds.height), top + min);

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Whether a pixel crop is, to within a pixel or two, the whole image.
 *
 * With the crop open whenever the Crop tab is, most Done presses arrive with the box untouched.
 * Applying that would re-encode the photo for nothing, and every re-encode costs a little quality,
 * so an untouched box is left alone. The tolerance covers the rounding of the box's edges.
 */
export function coversWholeImage(crop: Rect, image: Size, tolerance = 2): boolean {
  return (
    crop.x <= tolerance &&
    crop.y <= tolerance &&
    image.width - (crop.x + crop.width) <= tolerance &&
    image.height - (crop.y + crop.height) <= tolerance
  );
}

/**
 * How far in from the edge of the crop area the photo and the box sit.
 *
 * A handle's touch target is 44 pt, centred on the box edge. With the box flush against the area,
 * half of every outer handle hung outside it: the target was pushed inward, so the outer half of the
 * knob (the part a finger aims at) answered nothing, and on the left and right that half lies in the
 * strip where the system takes a swipe as Back and closes the editor. Insetting by more than half a
 * target puts every handle wholly inside the area, clear of that strip.
 */
export const CROP_INSET = 32;

/** What is left of `area` once the inset is taken off every side: where the photo is fitted. */
export function insetArea(area: Size, inset: number): Size {
  return {
    width: Math.max(1, area.width - 2 * inset),
    height: Math.max(1, area.height - 2 * inset),
  };
}

/** The box after dragging the whole of it by (dx, dy) from where the drag began, kept inside the inset. */
export function moveRectInside(start: Rect, dx: number, dy: number, area: Size, inset: number): Rect {
  'worklet';
  const maxX = Math.max(inset, area.width - inset - start.width);
  const maxY = Math.max(inset, area.height - inset - start.height);
  return {
    x: Math.min(Math.max(start.x + dx, inset), maxX),
    y: Math.min(Math.max(start.y + dy, inset), maxY),
    width: start.width,
    height: start.height,
  };
}

/** `resizeRect` for a box in whole-area coordinates that has to stay inside the inset. */
export function resizeRectInside(
  start: Rect,
  dx: number,
  dy: number,
  edges: CropEdges,
  area: Size,
  minSize: number,
  inset: number,
): Rect {
  'worklet';
  const innerWidth = Math.max(1, area.width - 2 * inset);
  const innerHeight = Math.max(1, area.height - 2 * inset);
  const next = resizeRect(
    { x: start.x - inset, y: start.y - inset, width: start.width, height: start.height },
    dx, dy, edges, { width: innerWidth, height: innerHeight }, minSize,
  );
  return { x: next.x + inset, y: next.y + inset, width: next.width, height: next.height };
}
