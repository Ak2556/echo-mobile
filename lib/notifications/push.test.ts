import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Registering a device for push, with the OS, Expo and the database stood in for.
// What is under test is what each outcome is called and what is done about it:
// the permission being on must never be reported as "denied" because a token
// could not be fetched, a refused write must not read as success, and a failure
// that a second attempt could fix must get one.

const h = vi.hoisted(() => {
  const state = {
    platform: { OS: 'android' },
    permission: { status: 'granted', requestResult: 'granted', throwOnGet: false },
    token: { value: 'ExponentPushToken[abcdefghijklmnop]', error: null as unknown },
    project: { id: 'proj-1' as string | undefined },
    session: { userId: 'u1' as string | null },
    db: {
      upsertError: null as unknown,
      legacyError: null as unknown,
      upserts: [] as { table: string; row: Record<string, unknown>; opts: unknown }[],
      updates: [] as { table: string; row: Record<string, unknown> }[],
      deletes: [] as string[],
    },
    captured: [] as { error: Error; ctx: { tags?: Record<string, unknown> } }[],
    tracked: [] as string[],
    analyticsThrows: false,
    persistThrows: false,
    store: new Map<string, unknown>(),
  };
  const fns = {
    getPermissionsAsync: vi.fn(async () => {
      if (state.permission.throwOnGet) throw new Error('permission read failed');
      return { status: state.permission.status };
    }),
    requestPermissionsAsync: vi.fn(async () => {
      state.permission.status = state.permission.requestResult;
      return { status: state.permission.requestResult };
    }),
    getExpoPushTokenAsync: vi.fn(async () => {
      if (state.token.error) throw state.token.error;
      return { data: state.token.value };
    }),
    setNotificationHandler: vi.fn(),
  };
  return { state, fns };
});

vi.mock('react-native', () => ({ Platform: h.state.platform }));
vi.mock('expo-notifications', () => ({
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  ...h.fns,
}));
vi.mock('expo-constants', () => ({
  default: {
    get expoConfig() {
      return h.state.project.id ? { extra: { eas: { projectId: h.state.project.id } } } : { extra: {} };
    },
  },
}));
vi.mock('../supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: h.state.session.userId ? { user: { id: h.state.session.userId } } : null },
      })),
    },
    from: (table: string) => ({
      upsert: async (row: Record<string, unknown>, opts: unknown) => {
        h.state.db.upserts.push({ table, row, opts });
        return { error: h.state.db.upsertError };
      },
      update: (row: Record<string, unknown>) => ({
        eq: async () => {
          h.state.db.updates.push({ table, row });
          return { error: h.state.db.legacyError };
        },
      }),
      delete: () => ({
        eq: () => ({
          eq: async () => {
            h.state.db.deletes.push(table);
            return { error: null };
          },
        }),
      }),
    }),
  },
}));
vi.mock('../core/analytics', () => ({
  track: (event: string) => {
    if (h.state.analyticsThrows) throw new Error('analytics is down');
    h.state.tracked.push(event);
  },
}));
vi.mock('../core/monitoring', () => ({
  captureException: (error: Error, ctx: { tags?: Record<string, unknown> }) => { h.state.captured.push({ error, ctx }); },
}));
vi.mock('../../store/persist', () => ({
  persistGet: (key: string, fallback: unknown) => (h.state.store.has(key) ? h.state.store.get(key) : fallback),
  persistSet: (key: string, value: unknown) => {
    if (h.state.persistThrows) throw new Error('storage is full');
    h.state.store.set(key, value);
  },
}));
vi.mock('./channels', () => ({ registerNotificationChannels: async () => {} }));
vi.mock('./categories', () => ({ registerNotificationCategories: async () => {} }));
vi.mock('./activeChat', () => ({ isChatOpen: () => false }));

const START = new Date('2026-12-02T10:00:00.000Z');
const MIN = 60000;
const HOUR = 60 * MIN;
const TOKEN = 'ExponentPushToken[abcdefghijklmnop]';
const s = h.state;

/** A fresh copy of the module, so what one test learned about the device is not known to the next. */
async function load() {
  vi.resetModules();
  return await import('./push');
}

const tokenFetches = () => h.fns.getExpoPushTokenAsync.mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  s.platform.OS = 'android';
  s.permission = { status: 'granted', requestResult: 'granted', throwOnGet: false };
  s.token = { value: TOKEN, error: null };
  s.project.id = 'proj-1';
  s.session.userId = 'u1';
  s.db = { upsertError: null, legacyError: null, upserts: [], updates: [], deletes: [] };
  s.captured = [];
  s.tracked = [];
  s.analyticsThrows = false;
  s.persistThrows = false;
  s.store.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.doUnmock('./pushRegistration');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('registerForPush', () => {
  it('puts this device on the account and says so', async () => {
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toEqual({ token: TOKEN, granted: true, registered: true, reason: 'ok' });
    expect(s.db.upserts).toEqual([{
      table: 'push_tokens',
      row: { token: TOKEN, user_id: 'u1', platform: 'android', last_seen_at: START.toISOString() },
      opts: { onConflict: 'token' },
    }]);
    // The column older installs and two other edge functions still read.
    expect(s.db.updates).toEqual([{ table: 'profiles', row: { push_token: TOKEN } }]);
    expect(s.store.get('push:lastToken')).toBe(TOKEN);
    expect(s.tracked).toEqual(['push_permission_granted']);
    expect(s.captured).toEqual([]);
  });

  it('reports a refused permission as denied, and asks for no token', async () => {
    s.permission.status = 'denied';
    s.permission.requestResult = 'denied';
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ granted: false, registered: false, reason: 'denied', token: null });
    expect(tokenFetches()).toBe(0);
    expect(s.tracked).toEqual(['push_permission_denied']);
  });

  // The reported symptom: the permission is on, the token fetch fails, and Settings
  // said "Notifications permission denied".
  it('does not call a failed token fetch a denied permission', async () => {
    s.token.error = new Error('Invalid projectId');
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ granted: true, registered: false, reason: 'token_failed' });
    expect(s.tracked).not.toContain('push_permission_denied');
    expect(s.db.upserts).toEqual([]);
  });

  it('does not call a write the database refused a success', async () => {
    s.db.upsertError = { code: '42501', message: 'new row violates row-level security policy for table "push_tokens"' };
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ granted: true, registered: false, reason: 'save_failed', code: '42501', token: TOKEN });
    expect(s.tracked).not.toContain('push_permission_granted');
    // The legacy column is still written: the server reads it, so the device may yet receive.
    expect(s.db.updates).toHaveLength(1);
  });

  it('says a build with no project id can never register', async () => {
    s.project.id = undefined;
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ granted: true, registered: false, reason: 'no_project' });
    expect(tokenFetches()).toBe(0);
    expect(s.captured).toHaveLength(1);
    expect(s.captured[0].ctx.tags).toMatchObject({ source: 'push_register', stage: 'no_project' });
  });

  it('keeps the token for later when nobody is signed in', async () => {
    s.session.userId = null;
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ granted: true, registered: false, reason: 'no_session', token: TOKEN });
    expect(s.db.upserts).toEqual([]);
  });

  it('says so when the OS will not say whether the permission is on', async () => {
    s.permission.throwOnGet = true;
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ granted: false, registered: false, reason: 'permission_error' });
    expect(s.captured.map((c) => c.ctx.tags)).toEqual([{ source: 'push_register', stage: 'permission' }]);
  });

  // Whatever else goes wrong inside, the answer is an answer: it must not be a thrown error
  // in a toggle's handler, and it must not be "ok" for a device that is not on file.
  it('turns an unexpected failure into an answer that is not a success, and says so once', async () => {
    s.persistThrows = true; // the token cannot be remembered on the phone
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ registered: false, reason: 'token_failed' });
    expect(s.captured.map((c) => c.ctx.tags)).toEqual([{ source: 'push_register', stage: 'unexpected' }]);
    await registerForPush();
    expect(s.captured).toHaveLength(1);
  });

  it('is not changed by an analytics call that fails', async () => {
    s.analyticsThrows = true;
    const { registerForPush } = await load();
    expect(await registerForPush()).toMatchObject({ registered: true, reason: 'ok' });
    s.permission.status = 'denied';
    s.permission.requestResult = 'denied';
    await vi.advanceTimersByTimeAsync(MIN);
    expect(await registerForPush()).toMatchObject({ registered: false, reason: 'denied' });
    expect(s.captured).toEqual([]);
  });

  it('does not stack retry timers when it fails twice before the first retry is due', async () => {
    s.token.error = new Error('Invalid projectId');
    const { registerPushAndStoreToken, registerForPush } = await load();
    await registerPushAndStoreToken('u1'); // fails: a retry is due in 30 s
    await vi.advanceTimersByTimeAsync(5000);
    await registerForPush(); // fails again: the retry moves to the 2 minute step, and the 30 s one is gone
    expect(tokenFetches()).toBe(2);
    await vi.advanceTimersByTimeAsync(26 * 1000); // 31 s after the first: where the first timer would have fired
    expect(tokenFetches()).toBe(2);
    await vi.advanceTimersByTimeAsync(100 * 1000); // 131 s: the second timer, 2 min after the second failure
    expect(tokenFetches()).toBe(3);
  });

  it('does nothing on web, and does not count it as a refusal', async () => {
    s.platform.OS = 'web';
    const { registerForPush } = await load();
    const r = await registerForPush();
    expect(r).toMatchObject({ granted: false, registered: false, reason: 'web', token: null });
    expect(h.fns.getPermissionsAsync).not.toHaveBeenCalled();
    expect(s.tracked).toEqual([]);
  });

  it('lets simultaneous callers share one registration', async () => {
    const { registerForPush } = await load();
    const [a, b] = await Promise.all([registerForPush(), registerForPush()]);
    expect(a).toBe(b);
    expect(tokenFetches()).toBe(1);
    expect(s.db.upserts).toHaveLength(1);
  });

  // React Native's HTTP client has no timeout, so a request on a dead connection can
  // hang. One hung attempt must not stop every later one.
  it('stops sharing an attempt that has hung, and is not confused when it finally ends', async () => {
    type Fetched = { data: string };
    let release: (v: Fetched) => void = () => {};
    h.fns.getExpoPushTokenAsync.mockImplementationOnce(() => new Promise<Fetched>((resolve) => { release = resolve; }));
    const { registerForPush } = await load();
    const hung = registerForPush();
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(tokenFetches()).toBe(1);
    // Still within its time: the same attempt.
    const sameAttempt = registerForPush();
    expect(tokenFetches()).toBe(1);

    // Past it: a new attempt, which is not held up by the first.
    await vi.advanceTimersByTimeAsync(31 * 1000);
    const fresh = await registerForPush();
    expect(fresh).toMatchObject({ reason: 'ok', registered: true });
    expect(tokenFetches()).toBe(2);

    // Another that hangs, and a caller that arrives while it runs and shares it.
    h.fns.getExpoPushTokenAsync.mockImplementationOnce(() => new Promise<Fetched>(() => {}));
    await vi.advanceTimersByTimeAsync(MIN);
    void registerForPush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tokenFetches()).toBe(3);
    void registerForPush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tokenFetches()).toBe(3);

    // The first one ends at last. It finishes quietly and does not clear the place of the one running.
    release({ data: TOKEN });
    await expect(hung).resolves.toMatchObject({ reason: 'ok' });
    await expect(sameAttempt).resolves.toMatchObject({ reason: 'ok' });
    void registerForPush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tokenFetches()).toBe(3);
  });

  describe('what reaches the crash reporter', () => {
    it('does not carry the original error\'s stack, which repeats its message', async () => {
      const original = new Error('Invalid projectId');
      original.stack = 'Error: Invalid projectId\n    at ORIGINAL_STACK_MARKER (file.js:1:1)\nuser@example.com@host';
      s.token.error = original;
      const { registerForPush } = await load();
      await registerForPush();
      expect(s.captured).toHaveLength(1);
      expect(String(s.captured[0].error.stack)).not.toContain('ORIGINAL_STACK_MARKER');
      expect(String(s.captured[0].error.stack)).not.toContain('user@example.com');
    });

    it('keeps a database error that reads like a lost connection, because the database answered', async () => {
      s.db.upsertError = { code: '57014', message: 'canceling statement due to statement timeout' };
      const { registerForPush } = await load();
      await registerForPush();
      expect(s.captured).toHaveLength(1);
      expect(s.captured[0].ctx.tags).toEqual({ source: 'push_token_save', stage: 'upsert', code: '57014' });
      expect(s.captured[0].error.message).toBe('canceling statement due to statement timeout');
    });

    it('leaves the database\'s own words readable', async () => {
      s.db.upsertError = { code: 'P0001', message: 'rate_limit_exceeded:push_token_hour:60:900' };
      const { registerForPush } = await load();
      await registerForPush();
      expect(s.captured[0].error.message).toBe('rate_limit_exceeded:push_token_hour:60:900');
    });

    it('is cleaned of the push token and of who the account is', async () => {
      s.session.userId = 'acct-7f3a9c';
      s.token.error = new Error(
        'Registration failed for ExponentPushToken[abcdefghijklmnop] of user 123e4567-e89b-12d3-a456-426614174000',
      );
      const { registerForPush } = await load();
      await registerForPush();
      expect(s.captured).toHaveLength(1);
      const sent = `${s.captured[0].error.message}\n${s.captured[0].error.stack}\n${JSON.stringify(s.captured[0].ctx)}`;
      expect(sent).not.toContain('abcdefghijklmnop');
      expect(sent).not.toContain('123e4567');
      expect(sent).not.toContain('acct-7f3a9c');
      expect(s.captured[0].error.message).toBe('Registration failed for ExponentPushToken[redacted] of user [id]');
      expect(s.captured[0].ctx.tags).toEqual({ source: 'push_register', stage: 'token' });
    });

    it('is one report per cause per run, not one per attempt', async () => {
      s.token.error = new Error('Invalid projectId');
      const { registerForPush } = await load();
      await registerForPush();
      await registerForPush();
      await registerForPush();
      expect(s.captured).toHaveLength(1);
    });

    it('names the database code, so different refusals are different reports', async () => {
      s.db.upsertError = { code: '42501', message: 'row-level security' };
      const { registerForPush } = await load();
      await registerForPush();
      s.db.upsertError = { code: '23505', message: 'duplicate key' };
      await vi.advanceTimersByTimeAsync(MIN);
      await registerForPush();
      expect(s.captured.map((c) => c.ctx.tags)).toEqual([
        { source: 'push_token_save', stage: 'upsert', code: '42501' },
        { source: 'push_token_save', stage: 'upsert', code: '23505' },
      ]);
    });

    it('leaves out a failure that only means the phone is offline', async () => {
      s.token.error = new Error('Network request failed');
      s.db.upsertError = null;
      const { registerForPush } = await load();
      const r = await registerForPush();
      expect(r.reason).toBe('token_failed');
      expect(s.captured).toEqual([]);

      s.token.error = null;
      s.db.upsertError = { code: '', message: 'TypeError: Network request failed' };
      await vi.advanceTimersByTimeAsync(MIN);
      const saved = await registerForPush();
      expect(saved).toMatchObject({ reason: 'save_failed' });
      expect(saved.code).toBeUndefined();
      expect(s.captured).toEqual([]);
    });
  });
});

describe('registerPushAndStoreToken', () => {
  it('registers at launch when the permission is already on', async () => {
    const { registerPushAndStoreToken } = await load();
    await registerPushAndStoreToken('u1');
    expect(s.db.upserts).toHaveLength(1);
  });

  it('never asks for the permission itself', async () => {
    const { registerPushAndStoreToken } = await load();
    for (const status of ['undetermined', 'denied']) {
      s.permission.status = status;
      await registerPushAndStoreToken('u1', 'launch');
      await registerPushAndStoreToken('u1', 'foreground');
    }
    expect(h.fns.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(tokenFetches()).toBe(0);
  });

  it('does nothing, and does not prompt, when the permission cannot be read', async () => {
    s.permission.throwOnGet = true;
    const { registerPushAndStoreToken } = await load();
    await registerPushAndStoreToken('u1');
    expect(h.fns.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(tokenFetches()).toBe(0);
    expect(s.captured[0].ctx.tags).toMatchObject({ stage: 'permission_status' });
  });

  it('does nothing without an account', async () => {
    const { registerPushAndStoreToken } = await load();
    await registerPushAndStoreToken(undefined);
    await registerPushAndStoreToken(null);
    expect(h.fns.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it('registers anyway when the decision about whether to cannot be made', async () => {
    vi.doMock('./pushRegistration', async (importOriginal) => ({
      ...(await importOriginal<typeof import('./pushRegistration')>()),
      shouldAttemptRegistration: () => { throw new Error('boom'); },
    }));
    const { registerPushAndStoreToken } = await load();
    await registerPushAndStoreToken('u1', 'foreground');
    expect(s.db.upserts).toHaveLength(1);
    expect(s.captured.map((c) => c.ctx.tags)).toEqual([{ source: 'push_register', stage: 'guard' }]);
  });

  it('does not register twice because effects fired twice', async () => {
    const { registerPushAndStoreToken } = await load();
    await registerPushAndStoreToken('u1');
    await vi.advanceTimersByTimeAsync(5000);
    await registerPushAndStoreToken('u1');
    expect(tokenFetches()).toBe(1);
  });

  it('treats a different account as one that has never registered', async () => {
    const { registerPushAndStoreToken } = await load();
    await registerPushAndStoreToken('u1');
    s.session.userId = 'u2';
    await vi.advanceTimersByTimeAsync(1000);
    await registerPushAndStoreToken('u2');
    expect(s.db.upserts.map((u) => u.row.user_id)).toEqual(['u1', 'u2']);
  });

  describe('when the app comes back to the front', () => {
    it('leaves a device that registered recently alone, and checks it again after twelve hours', async () => {
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1', 'launch');
      await vi.advanceTimersByTimeAsync(11 * MIN);
      await registerPushAndStoreToken('u1', 'foreground');
      expect(tokenFetches()).toBe(1);
      await vi.advanceTimersByTimeAsync(12 * HOUR);
      await registerPushAndStoreToken('u1', 'foreground');
      expect(tokenFetches()).toBe(2);
    });

    it('picks up a permission switched on in the system settings while the app was away', async () => {
      s.permission.status = 'denied';
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1', 'launch');
      expect(tokenFetches()).toBe(0);
      s.permission.status = 'granted';
      await vi.advanceTimersByTimeAsync(2 * MIN);
      await registerPushAndStoreToken('u1', 'foreground');
      expect(s.db.upserts).toHaveLength(1);
    });

    it('tries again after a failure, but not more than every ten minutes', async () => {
      s.token.error = new Error('Invalid projectId');
      const { registerPushAndStoreToken, cancelPushRetry } = await load();
      await registerPushAndStoreToken('u1', 'launch'); // attempt 1 fails
      cancelPushRetry(); // so that only coming back to the app can try again
      await vi.advanceTimersByTimeAsync(5 * MIN);
      await registerPushAndStoreToken('u1', 'foreground');
      expect(tokenFetches()).toBe(1);
      await vi.advanceTimersByTimeAsync(6 * MIN); // eleven minutes since the failure
      await registerPushAndStoreToken('u1', 'foreground');
      expect(tokenFetches()).toBe(2);
    });

    it('stays out of the way of someone who turned notifications off in the app', async () => {
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1', 'foreground', { notificationsEnabled: false });
      expect(tokenFetches()).toBe(0);
      await registerPushAndStoreToken('u1', 'foreground', { notificationsEnabled: true });
      expect(tokenFetches()).toBe(1);
    });
  });

  describe('retrying a failure while the app stays open', () => {
    it('waits 30 seconds, 2 minutes, then 10, and then stops', async () => {
      s.token.error = new Error('Invalid projectId');
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1');
      expect(tokenFetches()).toBe(1);

      await vi.advanceTimersByTimeAsync(29999);
      expect(tokenFetches()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(tokenFetches()).toBe(2);

      await vi.advanceTimersByTimeAsync(2 * MIN);
      expect(tokenFetches()).toBe(3);

      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(tokenFetches()).toBe(4);

      await vi.advanceTimersByTimeAsync(3 * HOUR);
      expect(tokenFetches()).toBe(4);
    });

    it('stops once a retry works', async () => {
      s.token.error = new Error('Invalid projectId');
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1');
      s.token.error = null;
      await vi.advanceTimersByTimeAsync(30 * 1000);
      expect(s.db.upserts).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(3 * HOUR);
      expect(tokenFetches()).toBe(2);
    });

    it('can be cancelled', async () => {
      s.token.error = new Error('Invalid projectId');
      const { registerPushAndStoreToken, cancelPushRetry } = await load();
      await registerPushAndStoreToken('u1');
      cancelPushRetry();
      await vi.advanceTimersByTimeAsync(3 * HOUR);
      expect(tokenFetches()).toBe(1);
    });

    it('retries a write that never reached the database', async () => {
      s.db.upsertError = { code: '', message: 'TypeError: Network request failed' };
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1');
      await vi.advanceTimersByTimeAsync(31 * 1000);
      expect(s.db.upserts).toHaveLength(2);
    });

    it('does not retry a write the database refused, which a retry cannot change', async () => {
      s.db.upsertError = { code: '42501', message: 'row-level security' };
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1');
      await vi.advanceTimersByTimeAsync(3 * HOUR);
      expect(s.db.upserts).toHaveLength(1);
    });

    it('waits out the hourly limit on token writes instead of adding to it', async () => {
      s.db.upsertError = { code: 'P0001', message: 'rate_limit_exceeded:push_token_hour:60:900' };
      const { registerPushAndStoreToken } = await load();
      await registerPushAndStoreToken('u1', 'launch');
      expect(s.db.upserts).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(11 * MIN);
      await registerPushAndStoreToken('u1', 'foreground');
      expect(s.db.upserts).toHaveLength(1);

      s.db.upsertError = null;
      await vi.advanceTimersByTimeAsync(HOUR);
      await registerPushAndStoreToken('u1', 'foreground');
      expect(s.db.upserts).toHaveLength(2);
    });
  });
});

describe('clearPushToken', () => {
  it('removes this device from the account', async () => {
    const { registerForPush, clearPushToken } = await load();
    await registerForPush();
    await clearPushToken();
    expect(s.db.deletes).toEqual(['push_tokens']);
    expect(s.store.get('push:lastToken')).toBe('');
    expect(s.db.updates.at(-1)).toEqual({ table: 'profiles', row: { push_token: null } });
  });

  it('makes the next registration a first one', async () => {
    const { registerPushAndStoreToken, clearPushToken } = await load();
    await registerPushAndStoreToken('u1');
    await vi.advanceTimersByTimeAsync(11 * MIN);
    await registerPushAndStoreToken('u1', 'foreground');
    expect(tokenFetches()).toBe(1); // registered recently: left alone

    await clearPushToken();
    await registerPushAndStoreToken('u1', 'foreground');
    expect(tokenFetches()).toBe(2); // cleared: nothing is on file any more
  });

  it('stops a retry that was waiting', async () => {
    s.token.error = new Error('Invalid projectId');
    const { registerPushAndStoreToken, clearPushToken } = await load();
    await registerPushAndStoreToken('u1');
    expect(tokenFetches()).toBe(1);
    await clearPushToken();
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(tokenFetches()).toBe(1);
  });

  it('does not let a registration that was running when notifications were turned off arm a retry', async () => {
    type Fetched = { data: string };
    let fail: (e: Error) => void = () => {};
    h.fns.getExpoPushTokenAsync.mockImplementationOnce(() => new Promise<Fetched>((_, reject) => { fail = reject; }));
    const { registerPushAndStoreToken, clearPushToken } = await load();
    const running = registerPushAndStoreToken('u1');
    await vi.advanceTimersByTimeAsync(1000);
    expect(tokenFetches()).toBe(1);

    await clearPushToken(); // the person turns notifications off while the token is being fetched
    fail(new Error('Invalid projectId'));
    await running;

    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(tokenFetches()).toBe(1);
  });
});
