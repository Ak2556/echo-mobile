import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setRemoteRepost, setRemoteLike, recordRemoteEchoView } from './supabaseEchoApi';

const insertMock = vi.fn(() => ({ error: null as unknown }));
const tablesTouched: string[] = [];
const deleteChainMock = vi.fn(() => ({
  eq: vi.fn(() => ({
    eq: vi.fn(() => ({ error: null as unknown })),
  })),
}));

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(() =>
        Promise.resolve({ data: { session: { user: { id: 'test-user' } } }, error: null })
      ),
    },
    from: vi.fn((table: string) => {
      tablesTouched.push(table);
      return { insert: insertMock, delete: deleteChainMock };
    }),
  },
}));

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  readAsStringAsync: vi.fn(),
  uploadAsync: vi.fn(),
}));

describe('setRemoteRepost', () => {
  beforeEach(() => {
    insertMock.mockReset();
    insertMock.mockReturnValue({ error: null });
    deleteChainMock.mockClear();
  });

  it('inserts echo_reposts when repost is true', async () => {
    await setRemoteRepost('echo-1', true);
    expect(insertMock).toHaveBeenCalledWith({ echo_id: 'echo-1', user_id: 'test-user' });
  });

  it('calls delete when repost is false', async () => {
    await setRemoteRepost('echo-1', false);
    expect(deleteChainMock).toHaveBeenCalled();
  });
});

describe('recordRemoteEchoView', () => {
  beforeEach(() => {
    insertMock.mockReset();
    insertMock.mockReturnValue({ error: null });
  });

  it('inserts echo_views when session exists', async () => {
    await recordRemoteEchoView('echo-9');
    expect(insertMock).toHaveBeenCalledWith({ echo_id: 'echo-9', user_id: 'test-user' });
  });

  it('swallows unique violations', async () => {
    insertMock.mockReturnValue({
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });
    await expect(recordRemoteEchoView('echo-9')).resolves.toBeUndefined();
  });
});

describe('setRemoteLike', () => {
  beforeEach(() => {
    insertMock.mockReset();
    insertMock.mockReturnValue({ error: null });
    deleteChainMock.mockClear();
    tablesTouched.length = 0;
  });

  // A like can come from the feed card, a Reverb double-tap, the thread page
  // or a voice command, and only a card tap used to record a view. Likes
  // outran views on 123 of 131 posts. A like is proof the viewer saw the post.
  it('records a view alongside the like, so likes cannot outrun views', async () => {
    await setRemoteLike('echo-3', true);
    await Promise.resolve();
    expect(tablesTouched).toContain('echo_likes');
    expect(tablesTouched).toContain('echo_views');
  });

  it('does not record a view when the like is removed', async () => {
    await setRemoteLike('echo-3', false);
    await Promise.resolve();
    expect(tablesTouched).toEqual(['echo_likes']);
  });

  it('records no view when the like itself failed', async () => {
    insertMock.mockReturnValue({ error: { code: '42501', message: 'permission denied' } });
    await expect(setRemoteLike('echo-3', true)).rejects.toBeTruthy();
    expect(tablesTouched).toEqual(['echo_likes']);
  });
});
