import { beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadEchoImages } from './supabaseEchoApi';
import { withEditedPhoto } from './media/composerMedia';

// The editor always writes a JPEG, but the composer kept the picker's description of the photo, so an edited
// PNG screenshot went up labelled image/png, under a .png key, with JPEG bytes in it.

const uploadAsync = vi.fn(async (..._args: unknown[]) => ({ status: 200 }));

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
  uploadAsync: (...args: unknown[]) => uploadAsync(...args),
}));

// No real image work: the edited file is already small enough, so nothing is re-encoded.
vi.mock('./media/imageUploadPrep', async importOriginal => {
  const actual = await importOriginal<typeof import('./media/imageUploadPrep')>();
  return { ...actual, downscaleForUpload: vi.fn(async () => undefined) };
});

const picked = {
  uri: 'file:///cache/ImagePicker/shot.png',
  mimeType: 'image/png',
  fileName: 'Screenshot_1.png',
  width: 1080,
  height: 2400,
};
const edited = { uri: 'file:///cache/ImageManipulator/edited.jpg', width: 1080, height: 1080 };

describe('uploading an edited photo', () => {
  let keyRequests: string[];

  beforeEach(() => {
    uploadAsync.mockClear();
    keyRequests = [];
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      keyRequests.push(decodeURIComponent(String(url)));
      return { ok: true, json: async () => ({ signedUrl: 'https://signed.invalid/x', publicUrl: 'https://cdn.invalid/p.jpg' }) };
    }));
  });

  const sent = () => uploadAsync.mock.calls[0] as unknown as [string, string, { headers: Record<string, string> }];

  it('sends the edited file, labelled as the JPEG it is, under a .jpg key', async () => {
    const [after] = withEditedPhoto([picked], 0, edited);
    await uploadEchoImages([after]);
    const [, uri, options] = sent();
    expect(uri).toBe(edited.uri);
    expect(options.headers['content-type']).toBe('image/jpeg');
    expect(keyRequests[0]).toMatch(/_0\.jpg/);
  });

  it('is what the old composer line got wrong: keeping the picked PNG label on the edited file', async () => {
    // The control: the same edited file with the picker's description left on it.
    await uploadEchoImages([{ ...picked, uri: edited.uri }]);
    const [, , options] = sent();
    expect(options.headers['content-type']).toBe('image/png');
    expect(keyRequests[0]).toMatch(/_0\.png/);
  });
});
