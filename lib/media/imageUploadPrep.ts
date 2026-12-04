import { Image, Platform } from 'react-native';

/**
 * Longest edge, in pixels, a photo is uploaded at.
 *
 * The picker's `quality` re-encodes but never resizes, so a phone camera's
 * 12–48 MP original went up whole: echo-media held 22 MB and 14 MB JPEGs, and
 * avatars averaged 1.9 MB for a circle drawn at 40 pt. Every viewer downloads
 * whatever was uploaded, so that size is paid once per view, not once per post.
 *
 * Avatars were 512 until 2026-11-26. A portrait photo came out 384 px wide, and
 * tapping a profile photo opens it full screen, where 384 px stretched across a
 * 1320 px iPhone was the pixelated picture a tester reported. 1080 square is
 * about 1.2x on the widest phone and roughly 150 KB.
 */
export const MAX_UPLOAD_EDGE = { post: 1600, avatar: 1080 } as const;

/**
 * The centred square of an image, or null when it is square already.
 *
 * An avatar is only ever seen as a circle cut from the middle, so everything
 * outside that square is bytes nobody sees, and keeping it means the visible
 * part gets fewer of the pixels the size cap allows.
 */
export function centerSquareCrop(
  width: number,
  height: number,
): { originX: number; originY: number; width: number; height: number } | null {
  if (!(width > 0) || !(height > 0) || width === height) return null;
  const side = Math.min(width, height);
  return {
    originX: Math.floor((width - side) / 2),
    originY: Math.floor((height - side) / 2),
    width: side,
    height: side,
  };
}

const JPEG_QUALITY = 0.8;

/** The resize that brings the longer edge down to `maxEdge`, or null when the image already fits. */
export function resizeForUpload(
  width: number,
  height: number,
  maxEdge: number,
): { width: number } | { height: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  if (Math.max(width, height) <= maxEdge) return null;
  // One dimension only: the manipulator derives the other from the aspect
  // ratio, so a wrong guess about orientation can never distort the image.
  return width >= height ? { width: maxEdge } : { height: maxEdge };
}

/**
 * HEIC is what an iPhone shoots, and the picker passes it through untouched.
 * Android and browsers cannot show it, so it is never uploaded as-is, even when
 * it is already small enough.
 */
export function isHeicUri(uri: string): boolean {
  return /\.hei[cf](?:$|[?#])/i.test(uri);
}

type Manipulator = typeof import('expo-image-manipulator');
type ExpoImageModule = typeof import('expo-image');

function loadManipulator(): Manipulator | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  try { return require('expo-image-manipulator') as Manipulator; } catch { return null; }
}

function loadExpoImage(): ExpoImageModule | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  try { return require('expo-image') as ExpoImageModule; } catch { return null; }
}

/**
 * Above this many pixels a photo is not decoded whole (4 bytes a pixel: 60 MP is 240 MB). A 48 MP iPhone
 * photo is under it; a 108 or 200 MP phone original is over it and goes straight to the downsampled decode.
 */
export const FULL_DECODE_MAX_PIXELS = 60_000_000;

/** What `prepareDownscale` needs from the phone, so the decisions can be tested without one. */
export interface DownscaleDeps {
  /** The pixel size, or a rejection when it cannot be read (React Native's `Image.getSize` decodes the whole image). */
  getSize(uri: string): Promise<{ width: number; height: number }>;
  /** Decodes the whole image and re-encodes it with these steps. Rejects when the image does not fit in memory. */
  render(uri: string, steps: { crop: ReturnType<typeof centerSquareCrop>; resize: ReturnType<typeof resizeForUpload> }): Promise<string>;
  /** Asks the native image loader for a decode that is already small, then encodes it. Null when it cannot. */
  renderDownsampled(uri: string, maxEdge: number): Promise<string | null>;
}

/**
 * The decisions of `downscaleForUpload`.
 *
 * The first route decodes the whole photo and shrinks it. That is what 12 MP originals take, but a 150 MP
 * one is about 590 MB as a bitmap, so on 2026-12-03 two such photos (7.9 and 6.4 MB) went up as they were:
 * either `Image.getSize` rejected or the full decode threw, and both ended in `null`, which uploads the
 * original. The second route has the loader decode at the target size to begin with, which needs no more
 * memory than a 1600 px photo does, so it is tried when the first cannot be, and when the size cannot be
 * read at all.
 */
export async function prepareDownscale(
  uri: string,
  maxEdge: number,
  options: { square?: boolean },
  deps: DownscaleDeps,
): Promise<string | null> {
  let size: { width: number; height: number } | null = null;
  try { size = await deps.getSize(uri); } catch { size = null; }

  if (size) {
    const crop = options.square ? centerSquareCrop(size.width, size.height) : null;
    const width = crop ? crop.width : size.width;
    const height = crop ? crop.height : size.height;
    const resize = resizeForUpload(width, height, maxEdge);
    if (!crop && !resize && !isHeicUri(uri)) return null;
    // A decode that runs out of memory is not always a rejection a catch can see, so a photo this size does not try it.
    if (size.width * size.height <= FULL_DECODE_MAX_PIXELS) {
      try {
        return await deps.render(uri, { crop, resize });
      } catch { /* not decodable whole: the second route */ }
    }
  }

  // Whatever happens here, the worst outcome is the one every failure had before: null, which uploads the original.
  try { return await deps.renderDownsampled(uri, maxEdge); } catch { return null; }
}

/** Best effort: frees native memory now instead of when the garbage collector gets to the shared object. */
function releaseRef(ref: unknown): void {
  try { (ref as { release?: () => void } | null)?.release?.(); } catch { /* nothing to free */ }
}

/**
 * A JPEG whose longest edge is at most `maxEdge`, made without decoding the whole photo first: expo-image's
 * loader decodes at the target size (Glide's sample size on Android, a thumbnail on iOS), and the
 * manipulator only encodes the result. Null when either piece is missing (an old build) or it fails.
 */
export async function downsampledJpeg(
  uri: string,
  maxEdge: number,
  quality: number = JPEG_QUALITY,
): Promise<{ uri: string; width: number; height: number } | null> {
  const manipulator = loadManipulator();
  const expoImage = loadExpoImage();
  if (!manipulator || !expoImage?.Image?.loadAsync) return null;
  let loaded: unknown = null;
  let rendered: unknown = null;
  try {
    loaded = await expoImage.Image.loadAsync(uri, { maxWidth: maxEdge, maxHeight: maxEdge });
    rendered = await manipulator.ImageManipulator.manipulate(loaded as never).renderAsync();
    const saved = await (rendered as { saveAsync: (o: object) => Promise<{ uri: string; width: number; height: number }> })
      .saveAsync({ compress: quality, format: manipulator.SaveFormat.JPEG });
    return { uri: saved.uri, width: saved.width, height: saved.height };
  } catch {
    return null;
  } finally {
    releaseRef(rendered);
    releaseRef(loaded);
  }
}

/**
 * A downscaled JPEG copy of a local image, or null to upload the original.
 *
 * A failure returns null rather than throwing: a photo uploaded at full size costs bandwidth, a post that
 * fails to publish is a bug. Remote URIs are already hosted, and web is left alone because its upload path
 * never reads a re-encoded file.
 */
export async function downscaleForUpload(
  uri: string,
  maxEdge: number,
  options: { square?: boolean } = {},
): Promise<string | null> {
  if (Platform.OS === 'web' || /^https?:\/\//i.test(uri)) return null;
  const manipulator = loadManipulator();
  if (!manipulator) return null;

  return prepareDownscale(uri, maxEdge, options, {
    getSize: u => Image.getSize(u),
    async render(u, { crop, resize }) {
      let context = manipulator.ImageManipulator.manipulate(u);
      if (crop) context = context.crop(crop);
      if (resize) context = context.resize(resize);
      const image = await context.renderAsync();
      const saved = await image.saveAsync({ compress: JPEG_QUALITY, format: manipulator.SaveFormat.JPEG });
      return saved.uri;
    },
    renderDownsampled: async (u, edge) => (await downsampledJpeg(u, edge))?.uri ?? null,
  });
}
