/**
 * Preview shape for a photo or video in the composer: the media's own aspect,
 * clamped to the 4:5 (portrait) … 1.91:1 (landscape) range. A single photo used
 * to be forced into 16:9, so a portrait phone photo showed as a cropped strip
 * of its middle and nobody could see what they were about to post.
 */
export function composerMediaAspect(width?: number | null, height?: number | null): number {
  if (!width || !height) return 4 / 5;
  return Math.min(1.91, Math.max(4 / 5, width / height));
}

/** "0:05", "1:12" — from expo-image-picker's duration, which is milliseconds. */
export function formatClipDuration(ms?: number | null): string | null {
  if (!ms || ms <= 0) return null;
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Tags as they will be posted: split on spaces or commas, leading # dropped, de-duplicated. */
export function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    const tag = part.replace(/^#+/, '').trim();
    if (tag) seen.add(tag);
  }
  return [...seen];
}

/** Touch position on a scrub bar as 0…1, clamped — a drag can leave the bar. */
export function scrubFraction(x: number, width: number): number {
  if (!width || width <= 0) return 0;
  return Math.min(1, Math.max(0, x / width));
}

/**
 * The most photos one post carries. The composer's counter and picker and the
 * uploader share this one number: they used to each have their own (six and four),
 * so the fifth and sixth photo were chosen, shown in the composer and then quietly
 * left out of the published post.
 */
export const MAX_POST_PHOTOS = 6;

/** What the photo editor hands back: the file it wrote, and that file's pixel size when it knows it. */
export interface EditedPhoto {
  uri: string;
  width?: number | null;
  height?: number | null;
}

interface PhotoLike {
  uri: string;
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  width?: number | null;
  height?: number | null;
}

/**
 * `images` with the photo at `index` replaced by its edited version.
 *
 * The picker's description of a photo (its type, file name and pixel size) stops being true the moment
 * the editor writes a new file: the editor always saves a JPEG, and a crop changes the shape. Carried
 * over, the old size framed a cropped photo in the original's shape in the composer, so a crop that was
 * applied looked as if it was not, and a PNG's type labelled JPEG bytes at upload. What is still true of
 * the photo (the description for screen readers) is kept.
 */
export function withEditedPhoto<T extends PhotoLike>(images: readonly T[], index: number, edited: EditedPhoto): T[] {
  return images.map((img, i) => (i !== index ? img : {
    ...img,
    uri: edited.uri,
    base64: null,
    mimeType: 'image/jpeg',
    fileName: null,
    width: edited.width ?? null,
    height: edited.height ?? null,
  }));
}
