import { describe, expect, it } from 'vitest';
import { createPersist, MMKV_OPEN_DIAG_KEY, MMKV_OPEN_RECORDED_KEY, mmkvFolderFromDocumentUri, mmkvOpenDiagnostic, openMMKV } from './persist';

// react-native-mmkv 4 has no `MMKV` class (only createMMKV), so the v3 call
// `new MMKV()` always threw, the try/catch swallowed it, and the whole app ran on
// the AsyncStorage fallback: every cold start waited for an async load while the
// store showed defaults ("Welcome back, Someone"). These tests pin the v4 API and
// the one-time move of existing users' saved state from AsyncStorage into MMKV.

function fakeMMKV(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const calls = { remove: 0, set: 0 };
  return {
    data, calls,
    getString: (k: string) => data.get(k),
    set: (k: string, v: string) => { calls.set++; data.set(k, v); },
    remove: (k: string) => { calls.remove++; return data.delete(k); },
    clearAll: () => data.clear(),
  };
}

function fakeAsync(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const log: string[] = [];
  return {
    data, log,
    setItem: async (k: string, v: string) => { log.push(`set ${k}`); data.set(k, v); },
    removeItem: async (k: string) => { log.push(`remove ${k}`); data.delete(k); },
    multiRemove: async (ks: string[]) => { ks.forEach(k => data.delete(k)); },
    getAllKeys: async () => [...data.keys()],
    multiGet: async (ks: readonly string[]) => ks.map(k => [k, data.get(k) ?? null] as [string, string | null]),
  };
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe('persist: first launch after the update (existing user, not migrated yet)', () => {
  it('still starts on the AsyncStorage path, so saved state is read exactly as before', async () => {
    const mmkv = fakeMMKV();
    const as = fakeAsync({ 'echo:displayName': JSON.stringify('Akash') });
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    expect(p.storageIsAsyncFallback).toBe(true);
    expect(p.persistGet('displayName', '')).toBe(''); // empty until hydrated: unchanged behaviour
    await p.storageHydrate();
    expect(p.persistGet('displayName', '')).toBe('Akash');
  });

  it('copies everything into MMKV after hydration and marks the move done', async () => {
    const mmkv = fakeMMKV();
    const as = fakeAsync({
      'echo:displayName': JSON.stringify('Akash'),
      'echo:termsAccepted': JSON.stringify('3.4'),
      'echo:outbox': JSON.stringify([{ id: 1 }]),
      'unrelated': 'not ours', // AsyncStorage keys without our prefix are not touched
    });
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    await p.storageHydrate();
    expect(mmkv.data.get('displayName')).toBe(JSON.stringify('Akash'));
    expect(mmkv.data.get('termsAccepted')).toBe(JSON.stringify('3.4'));
    expect(mmkv.data.get('outbox')).toBe(JSON.stringify([{ id: 1 }]));
    expect(mmkv.data.has('unrelated')).toBe(false);
    expect([...mmkv.data.keys()].some(k => k.startsWith('__'))).toBe(true); // the migrated marker
  });

  it('mirrors a write made in that session into MMKV, so the next launch does not lose it', async () => {
    const mmkv = fakeMMKV();
    const as = fakeAsync();
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    p.persistSet('theme', 'dark');
    await p.storageHydrate();
    p.persistSet('lang', 'hi'); // after the copy
    p.persistDelete('theme');
    expect(mmkv.data.get('lang')).toBe(JSON.stringify('hi'));
    expect(mmkv.data.has('theme')).toBe(false);
    await flush();
    expect(as.log).toContain('set echo:lang'); // AsyncStorage stays current for a rollback
  });

  it('a write made before hydration finishes is not overwritten by the older saved value', async () => {
    const mmkv = fakeMMKV();
    const as = fakeAsync({ 'echo:theme': JSON.stringify('light') });
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    p.persistSet('theme', 'dark'); // user changed it while the old state was still loading
    await p.storageHydrate();
    expect(p.persistGet('theme', '')).toBe('dark');
    expect(mmkv.data.get('theme')).toBe(JSON.stringify('dark'));
  });

  it('a fresh install has nothing to copy but is still marked, so the next launch uses MMKV', async () => {
    const mmkv = fakeMMKV();
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    await p.storageHydrate();
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    expect(next.storageIsAsyncFallback).toBe(false);
  });

  it('does not mark the move done when reading AsyncStorage failed, so it is retried next launch', async () => {
    const mmkv = fakeMMKV();
    const broken = { ...fakeAsync(), getAllKeys: async () => { throw new Error('disk'); } };
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => broken });
    await p.storageHydrate();
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    expect(next.storageIsAsyncFallback).toBe(true);
  });

  it('hydrates once however many callers ask', async () => {
    const as = fakeAsync({ 'echo:a': JSON.stringify(1) });
    let reads = 0;
    const counting = { ...as, getAllKeys: async () => { reads++; return [...as.data.keys()]; } };
    const p = createPersist({ loadMMKV: () => fakeMMKV(), loadAsyncStorage: () => counting });
    await Promise.all([p.storageHydrate(), p.storageHydrate()]);
    await p.storageHydrate();
    expect(reads).toBe(1);
  });
});

describe('persist: every launch after that (migrated)', () => {
  it('reads synchronously from MMKV with no hydration step', () => {
    const mmkv = fakeMMKV();
    const first = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    return first.storageHydrate().then(() => {
      first.persistSet('displayName', 'Akash');
      const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => { throw new Error('must not touch AsyncStorage'); } });
      expect(next.storageIsAsyncFallback).toBe(false);
      expect(next.persistGet('displayName', '')).toBe('Akash'); // available at once
    });
  });

  it('uses MMKV 4 methods: remove, not the old delete', async () => {
    const mmkv = fakeMMKV();
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    await p.storageHydrate();
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    next.persistSet('x', 1);
    next.persistDelete('x');
    expect(mmkv.calls.remove).toBeGreaterThan(0);
    expect(mmkv.data.has('x')).toBe(false);
  });

  it('storageHydrate is a no-op', async () => {
    const mmkv = fakeMMKV();
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    await p.storageHydrate();
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => { throw new Error('no'); } });
    await expect(next.storageHydrate()).resolves.toBeUndefined();
  });
});

describe('persist: MMKV cannot load', () => {
  it('behaves exactly as the AsyncStorage fallback did before', async () => {
    const as = fakeAsync({ 'echo:a': JSON.stringify('x') });
    const p = createPersist({ loadMMKV: () => null, loadAsyncStorage: () => as });
    expect(p.storageIsAsyncFallback).toBe(true);
    await p.storageHydrate();
    expect(p.persistGet('a', '')).toBe('x');
    p.persistSet('b', 2);
    await flush();
    expect(as.log).toContain('set echo:b');
  });

  it('works with neither backend (tests, web)', () => {
    const p = createPersist({ loadMMKV: () => null, loadAsyncStorage: () => null });
    p.persistSet('k', 'v');
    expect(p.persistGet('k', '')).toBe('v');
  });
});

// On the owner's iPhone the new build ran but MMKV never started: react-native-mmkv 4
// reads AppGroupIdentifier from Info.plist and, when the app is not entitled to that
// group, `createMMKV` THROWS ("Container for AppGroup ... not accessible"). The loader
// swallowed it and the app fell back to AsyncStorage with nothing to show for it.
// The simulator does not enforce entitlements, so only a real device hits this.
describe('openMMKV: the app group is not usable on this build', () => {
  const inst = () => fakeMMKV();

  it('uses the default location when it works, and never looks for another', () => {
    const configs: unknown[] = [];
    let asked = 0;
    const m = openMMKV({
      createMMKV: (c) => { configs.push({ ...c }); return inst(); },
      fallbackPath: () => { asked++; return '/docs/mmkv'; },
    });
    expect(m).not.toBeNull();
    expect(configs).toEqual([{ id: 'echo' }]);
    expect(asked).toBe(0);
  });

  it('retries once with an explicit path inside the app when the default throws', () => {
    const configs: { id: string; path?: string }[] = [];
    const reasons: unknown[] = [];
    const m = openMMKV({
      createMMKV: (c) => {
        configs.push({ ...c });
        if (c.path === undefined) throw new Error('Container for AppGroup "group.x" not accessible');
        return inst();
      },
      fallbackPath: () => '/var/mobile/App/Documents/mmkv',
      onFallback: (e) => reasons.push(e),
    });
    expect(m).not.toBeNull();
    expect(configs).toEqual([{ id: 'echo' }, { id: 'echo', path: '/var/mobile/App/Documents/mmkv' }]);
    expect(reasons).toHaveLength(1); // the failure is reported, not hidden
  });

  it('does not reuse the first config: createMMKV writes the app-group path into it before it throws', () => {
    const seen: (string | undefined)[] = [];
    const m = openMMKV({
      createMMKV: (c) => {
        seen.push(c.path);
        if (c.path === undefined) { c.path = '/group/container'; throw new Error('not accessible'); }
        return inst();
      },
      fallbackPath: () => '/docs/mmkv',
    });
    expect(m).not.toBeNull();
    expect(seen).toEqual([undefined, '/docs/mmkv']); // not '/group/container' on the retry
  });

  it('retries when the instance opens but the probe read fails', () => {
    let n = 0;
    const m = openMMKV({
      createMMKV: () => {
        n++;
        const i = inst();
        if (n === 1) i.getString = () => { throw new Error('broken binding'); };
        return i;
      },
      fallbackPath: () => '/docs/mmkv',
    });
    expect(m).not.toBeNull();
    expect(n).toBe(2);
  });

  it('gives up (AsyncStorage path) when the retry fails too', () => {
    const m = openMMKV({
      createMMKV: () => { throw new Error('no native module'); },
      fallbackPath: () => '/docs/mmkv',
    });
    expect(m).toBeNull();
  });

  it('gives up without a second attempt when there is no path to try', () => {
    let n = 0;
    const m = openMMKV({
      createMMKV: () => { n++; throw new Error('nope'); },
      fallbackPath: () => null,
    });
    expect(m).toBeNull();
    expect(n).toBe(1);
  });

  it('a fallbackPath that throws is just "no path", never an escaping error', () => {
    const m = openMMKV({
      createMMKV: () => { throw new Error('nope'); },
      fallbackPath: () => { throw new Error('no expo-file-system'); },
    });
    expect(m).toBeNull();
  });

  it('the instance it returns is the one createPersist treats as MMKV', async () => {
    const mmkv = fakeMMKV({ __echo_async_migrated__: '1', displayName: JSON.stringify('Akash') });
    const opened = openMMKV({
      createMMKV: (c) => { if (c.path === undefined) throw new Error('x'); return mmkv; },
      fallbackPath: () => '/docs/mmkv',
    });
    const p = createPersist({ loadMMKV: () => opened, loadAsyncStorage: () => null });
    expect(p.storageIsAsyncFallback).toBe(false);
    expect(p.persistGet('displayName', '')).toBe('Akash');
  });
});

describe('mmkvFolderFromDocumentUri', () => {
  it('turns the document directory URI into a plain path ending in /mmkv', () => {
    expect(mmkvFolderFromDocumentUri('file:///var/mobile/Containers/Data/Application/ABC-123/Documents/'))
      .toBe('/var/mobile/Containers/Data/Application/ABC-123/Documents/mmkv');
  });
  it('copes with no trailing slash, repeated slashes and a bare path', () => {
    expect(mmkvFolderFromDocumentUri('file:///a/Documents')).toBe('/a/Documents/mmkv');
    expect(mmkvFolderFromDocumentUri('file:///a/Documents//')).toBe('/a/Documents/mmkv');
    expect(mmkvFolderFromDocumentUri('/a/Documents/')).toBe('/a/Documents/mmkv');
  });
  it('decodes percent-escapes, since MMKV wants the real path', () => {
    expect(mmkvFolderFromDocumentUri('file:///a/My%20App/Documents/')).toBe('/a/My App/Documents/mmkv');
  });
  it('is null for anything that is not an absolute path', () => {
    expect(mmkvFolderFromDocumentUri('')).toBeNull();
    expect(mmkvFolderFromDocumentUri('file://')).toBeNull();
    expect(mmkvFolderFromDocumentUri('Documents/')).toBeNull();
    expect(mmkvFolderFromDocumentUri(undefined as unknown as string)).toBeNull();
  });
});

// A release build prints no JS logs, and a TestFlight/device build cannot be debugged,
// so when MMKV did not start on the owner's iPhone there was nothing to read: the file
// was missing and the reason was not recorded anywhere. openMMKV now says what each
// step did, so the real error can be read back from the device.
describe('openMMKV: records what happened', () => {
  it('reports one ok step when the default location works', () => {
    const seen: unknown[] = [];
    openMMKV({
      createMMKV: () => fakeMMKV(),
      fallbackPath: () => '/docs/mmkv',
      report: (steps) => seen.push(steps),
    });
    expect(seen).toEqual([[{ step: 'default', ok: true }]]);
  });

  it('reports the real error of the default attempt and of the retry', () => {
    const seen: unknown[] = [];
    openMMKV({
      createMMKV: (c) => { throw new Error(c.path ? 'cannot create file in /docs/mmkv' : 'Container for AppGroup "g" not accessible'); },
      fallbackPath: () => '/docs/mmkv',
      report: (steps) => seen.push(steps),
    });
    expect(seen).toEqual([[
      { step: 'default', ok: false, detail: 'Container for AppGroup "g" not accessible' },
      { step: 'path', ok: true, detail: '/docs/mmkv' },
      { step: 'documents', ok: false, detail: 'cannot create file in /docs/mmkv' },
    ]]);
  });

  it('says so when there was no folder to retry with, and why', () => {
    const seen: unknown[] = [];
    openMMKV({
      createMMKV: () => { throw new Error('nope'); },
      fallbackPath: () => { throw new Error('Cannot read property document of undefined'); },
      report: (steps) => seen.push(steps),
    });
    expect(seen).toEqual([[
      { step: 'default', ok: false, detail: 'nope' },
      { step: 'path', ok: false, detail: 'Cannot read property document of undefined' },
    ]]);
    const none: unknown[] = [];
    openMMKV({ createMMKV: () => { throw new Error('nope'); }, fallbackPath: () => null, report: (s) => none.push(s) });
    expect(none).toEqual([[{ step: 'default', ok: false, detail: 'nope' }, { step: 'path', ok: false, detail: 'no folder' }]]);
  });

  it('keeps each error short and copes with a thrown non-Error', () => {
    const seen: { detail?: string }[][] = [];
    openMMKV({
      createMMKV: () => { throw 'x'.repeat(5000); },
      fallbackPath: () => null,
      report: (steps) => seen.push(steps),
    });
    expect(seen[0][0].detail).toHaveLength(240);
  });

  it('a report that throws never breaks opening', () => {
    const m = openMMKV({
      createMMKV: () => fakeMMKV(),
      fallbackPath: () => '/docs/mmkv',
      report: () => { throw new Error('boom'); },
    });
    expect(m).not.toBeNull();
  });
});

describe('mmkvOpenDiagnostic', () => {
  const ok = [{ step: 'default' as const, ok: true }];
  it('records a start that worked, once, so "opened fine" can be told from "never ran"', () => {
    expect(JSON.parse(mmkvOpenDiagnostic(ok, false, 1700000000000)!)).toEqual({ at: 1700000000000, steps: ok });
  });
  it('keeps nothing once it is on record, so a healthy cold start makes no extra AsyncStorage call', () => {
    expect(mmkvOpenDiagnostic(ok, true)).toBeNull();
    expect(mmkvOpenDiagnostic([{ step: 'default', ok: false, detail: 'x' }], true)).toBeNull();
  });
  it('keeps every step, small enough for AsyncStorage to store it inline', () => {
    const steps = [
      { step: 'default' as const, ok: false, detail: 'x'.repeat(240) },
      { step: 'path' as const, ok: true, detail: 'p'.repeat(240) },
      { step: 'documents' as const, ok: false, detail: 'y'.repeat(240) },
    ];
    const text = mmkvOpenDiagnostic(steps, false, 1700000000000)!;
    expect(JSON.parse(text)).toEqual({ at: 1700000000000, steps });
    expect(text.length).toBeLessThan(1024); // react-native-async-storage keeps values under 1024 chars in manifest.json
  });
  it('lives outside the echo: keys, which are the only ones hydration copies into MMKV', () => {
    expect(MMKV_OPEN_DIAG_KEY.startsWith('echo:')).toBe(false);
    expect(MMKV_OPEN_RECORDED_KEY.startsWith('echo:')).toBe(false);
  });
});

describe('openMMKV: report hands over the instance', () => {
  it('the instance on success, null when nothing opened', () => {
    const got: unknown[] = [];
    const inst = fakeMMKV();
    openMMKV({ createMMKV: () => inst, fallbackPath: () => null, report: (_s, i) => got.push(i) });
    openMMKV({ createMMKV: () => { throw new Error('x'); }, fallbackPath: () => null, report: (_s, i) => got.push(i) });
    expect(got).toEqual([inst, null]);
  });
});
