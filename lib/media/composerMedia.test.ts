import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { composerMediaAspect, formatClipDuration, parseTags, scrubFraction, withEditedPhoto } from './composerMedia';

describe('composerMediaAspect', () => {
  it('keeps a photo its own shape within the feed range', () => {
    expect(composerMediaAspect(1080, 1350)).toBeCloseTo(0.8);     // portrait 4:5
    expect(composerMediaAspect(1920, 1080)).toBeCloseTo(16 / 9);  // landscape
    expect(composerMediaAspect(1080, 2400)).toBeCloseTo(0.8);     // tall screenshot clamps
    expect(composerMediaAspect(4000, 1000)).toBeCloseTo(1.91);    // panorama clamps
    expect(composerMediaAspect(null, null)).toBeCloseTo(0.8);
  });
});

describe('withEditedPhoto', () => {
  // A PNG screenshot as the picker hands it over, with a description added in the composer.
  const picked = {
    uri: 'file:///cache/ImagePicker/shot.png',
    base64: 'AAAA',
    mimeType: 'image/png',
    fileName: 'Screenshot_1.png',
    width: 4000,
    height: 3000,
    alt: 'a cat on a sofa',
  };
  const other = { uri: 'file:///cache/ImagePicker/other.jpg', mimeType: 'image/jpeg', fileName: 'other.jpg', width: 800, height: 600 };
  const edited = { uri: 'file:///cache/ImageManipulator/edited.jpg', width: 1500, height: 1500 };

  it('swaps in the edited file and describes it as what it is: a JPEG of the size the editor made', () => {
    const [after] = withEditedPhoto([picked], 0, edited);
    expect(after).toMatchObject({ uri: edited.uri, base64: null, mimeType: 'image/jpeg', fileName: null, width: 1500, height: 1500 });
  });

  it('frames a crop in its own shape, not the picked photo\'s', () => {
    // A square crop of a 4:3 photo was shown in a 4:3 frame, with the square file cover-fitted into it.
    expect(composerMediaAspect(picked.width, picked.height)).toBeCloseTo(4 / 3);
    const [after] = withEditedPhoto([picked], 0, edited);
    expect(composerMediaAspect(after.width, after.height)).toBeCloseTo(1);
  });

  it('keeps what is still true of the photo: its description for screen readers', () => {
    const [after] = withEditedPhoto([picked], 0, edited);
    expect(after.alt).toBe('a cat on a sofa');
  });

  it('leaves the other photos exactly as they were', () => {
    const [a, b] = withEditedPhoto([other, picked], 1, edited);
    expect(a).toBe(other);
    expect(b.uri).toBe(edited.uri);
  });

  it('does not change the list it was given', () => {
    const before = [picked];
    withEditedPhoto(before, 0, edited);
    expect(before[0]).toMatchObject({ uri: picked.uri, mimeType: 'image/png', width: 4000, height: 3000 });
  });

  it('does not claim the old shape when the editor could not say what size it made', () => {
    const [after] = withEditedPhoto([picked], 0, { uri: edited.uri });
    expect(after.width).toBeNull();
    expect(after.height).toBeNull();
    expect(composerMediaAspect(after.width, after.height)).toBeCloseTo(0.8);
  });

  it('changes nothing for an index that is not in the list', () => {
    const [a] = withEditedPhoto([other], 3, edited);
    expect(a).toBe(other);
  });
});

describe('formatClipDuration', () => {
  it('formats picker milliseconds', () => {
    expect(formatClipDuration(5000)).toBe('0:05');
    expect(formatClipDuration(72_400)).toBe('1:12');
    expect(formatClipDuration(0)).toBeNull();
    expect(formatClipDuration(undefined)).toBeNull();
  });
});

describe('scrubFraction', () => {
  it('maps a touch to 0…1 and clamps drags that leave the bar', () => {
    expect(scrubFraction(150, 300)).toBe(0.5);
    expect(scrubFraction(-20, 300)).toBe(0);
    expect(scrubFraction(400, 300)).toBe(1);
    expect(scrubFraction(10, 0)).toBe(0);
  });
});

describe('parseTags', () => {
  it('splits on spaces or commas, drops #, de-duplicates', () => {
    expect(parseTags('#travel, food  ai,#food')).toEqual(['travel', 'food', 'ai']);
    expect(parseTags('  , ')).toEqual([]);
  });
});

describe('composer option wiring', () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  const composer = src('app/create-post.tsx');

  it('publishes the same tags the preview shows', () => {
    expect(composer).toMatch(/const hashtags = parsedTags;/);
  });

  it('has no duplicate Library/Camera or Library/Record bars', () => {
    expect(composer).not.toMatch(/\{ttx\("Library"\)\}/);
    expect(composer).not.toMatch(/\{ttx\("Record"\)\}/);
  });

  it('Camera offers both photo and video', () => {
    expect(composer).toMatch(/label: ttx\('Take a photo'\)/);
    expect(composer).toMatch(/label: ttx\('Record a video'\)/);
  });

  it('multiline inputs start at the top on Android', () => {
    expect((composer.match(/textAlignVertical="top"/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('hides prompt and co-author chips while a poll replaces the body', () => {
    expect(composer).toMatch(/!\(pollActive && \(key === 'prompt' \|\| key === 'coauthor'\)\)/);
  });

  it('the mini-app bubble stays off the composer', () => {
    expect(src('components/mini-apps/FloatingMiniApp.tsx')).toMatch(/pathname === '\/create-post'/);
  });

  it('shows the picked song', () => {
    expect(composer).toMatch(/\{selectedMusic && \(/);
  });

  it('asks Spotify for at most 10 results (its limit since February 2026)', () => {
    expect(src('supabase/functions/spotify-search/index.ts')).toMatch(/const MAX_RESULTS = 10;/);
  });

  it('music search errors are readable, not the raw edge-function message', () => {
    expect(src('components/ui/MusicPicker.tsx')).not.toMatch(/setError\(err\.message/);
  });

  it('a local video that cannot preview never falls back to a WebView', () => {
    expect(src('components/feed/VideoPreview.tsx')).toMatch(/loadState === 'error' && !isLocalUri/);
  });

  it('the composer preview has transport controls; the feed does not opt in', () => {
    expect(composer).toMatch(/autoplay\s+controls/);
    // The live feed card must not pass `controls` to a video component. (This used to read
    // EchoCard.tsx, which was deleted as dead code; FeedCard is what the feed renders.)
    expect(src('components/feed/FeedCard.tsx')).not.toMatch(/<(VideoPreview|InlineVideo)[^>]*\bcontrols\b/s);
  });

  it('video pick and record offer the OS trim step', () => {
    expect((composer.match(/allowsEditing: true/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('does not reject posts on a client-side word list; moderation is server-side', () => {
    expect(composer).not.toMatch(/isToxic/);
    expect(composer).not.toMatch(/Moderation Error/);
    expect(src('supabase/functions/worker/handlers.ts')).toMatch(/const moderation: Handler/);
  });
});
