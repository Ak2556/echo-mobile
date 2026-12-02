import { beforeEach, describe, expect, it, vi } from 'vitest';

// The composer lets a post carry six photos (MAX_POST_PHOTOS), but the uploader
// stopped at four, so the fifth and sixth were chosen, shown in the composer and
// then quietly left out of the published post.

const uploadAsync = vi.fn(async () => ({ status: 200 }));

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(() =>
        Promise.resolve({ data: { session: { access_token: 'tok', user: { id: 'test-user' } } }, error: null }),
      ),
    },
    rpc: vi.fn(() => Promise.resolve({ error: null })),
  },
}));

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  FileSystemSessionType: { BACKGROUND: 0 },
  readAsStringAsync: vi.fn(),
  uploadAsync: (...args: unknown[]) => (uploadAsync as (...a: unknown[]) => unknown)(...args),
}));

// No real image work: the pick is already small enough, so nothing is re-encoded.
vi.mock('./media/imageUploadPrep', async importOriginal => {
  const actual = await importOriginal<typeof import('./media/imageUploadPrep')>();
  return { ...actual, downscaleForUpload: vi.fn(async () => undefined) };
});

import { uploadEchoImages } from './supabaseEchoApi';
import { MAX_POST_PHOTOS } from './media/composerMedia';

const photos = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ uri: `file:///photo-${i}.jpg`, mimeType: 'image/jpeg' }));

describe('uploadEchoImages', () => {
  beforeEach(() => {
    uploadAsync.mockClear();
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ signedUrl: `https://signed.invalid/${n}`, publicUrl: `https://cdn.invalid/p${n++}.jpg` }),
    })));
  });

  it('allows as many photos as the composer does', () => {
    expect(MAX_POST_PHOTOS).toBe(6);
  });

  it('uploads every photo up to that limit, so the fifth and sixth are not dropped', async () => {
    const urls = await uploadEchoImages(photos(MAX_POST_PHOTOS));
    expect(urls).toHaveLength(MAX_POST_PHOTOS);
    expect(uploadAsync).toHaveBeenCalledTimes(MAX_POST_PHOTOS);
  });

  it('still stops at the limit', async () => {
    const urls = await uploadEchoImages(photos(MAX_POST_PHOTOS + 3));
    expect(urls).toHaveLength(MAX_POST_PHOTOS);
  });

  it('uploads fewer photos as given', async () => {
    expect(await uploadEchoImages(photos(3))).toHaveLength(3);
  });
});
