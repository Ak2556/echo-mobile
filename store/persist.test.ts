import { describe, expect, it } from 'vitest';
import { createPersist } from './persist';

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
  it('reads synchronously from MMKV with no hydration step, and leaves AsyncStorage alone once the old copy is gone', async () => {
    const mmkv = fakeMMKV();
    const first = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    await first.storageHydrate();
    first.persistSet('displayName', 'Akash');
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => fakeAsync() });
    expect(next.storageIsAsyncFallback).toBe(false);
    expect(next.persistGet('displayName', '')).toBe('Akash'); // available at once
    await next.purgeLegacyCopy(); // the one-off removal of the old copy
    let loads = 0;
    const later = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => { loads++; throw new Error('must not touch AsyncStorage'); } });
    expect(later.persistGet('displayName', '')).toBe('Akash');
    await later.storageHydrate();
    expect(loads).toBe(0);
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

  it('never removes anything from AsyncStorage on its own', async () => {
    const as = fakeAsync({ 'echo:a': JSON.stringify('x') });
    const p = createPersist({ loadMMKV: () => null, loadAsyncStorage: () => as });
    await p.storageHydrate();
    await p.purgeLegacyCopy(); // nothing to purge without MMKV: AsyncStorage is the store
    expect(as.data.has('echo:a')).toBe(true);
  });
});

// The move leaves the old AsyncStorage copy behind. Once MMKV is the source of truth,
// sign-out and "clear all data" reach MMKV only, so a copy that stayed would keep the
// last account's saved state on disk, and a cleared MMKV would fall back to reading it.
describe('persist: the AsyncStorage copy the move leaves behind', () => {
  const legacy = () => ({
    'echo:displayName': JSON.stringify('Akash'),
    'echo:chat:savedMessages': JSON.stringify([{ id: 'm1', text: 'private' }]),
    'echo/share-draft': 'another module, its own key', // not our prefix
    'mini:expenses': 'another module, its own key',
  });

  async function migrated(as: ReturnType<typeof fakeAsync>) {
    const mmkv = fakeMMKV();
    const first = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    await first.storageHydrate();
    return mmkv;
  }

  it('is still there in the launch that does the move, so nothing is lost if that launch is cut short', async () => {
    const as = fakeAsync(legacy());
    await migrated(as);
    expect(as.data.has('echo:displayName')).toBe(true);
  });

  it('is removed on the first launch after the move, and only our own keys go', async () => {
    const as = fakeAsync(legacy());
    const mmkv = await migrated(as);
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    await next.purgeLegacyCopy();
    expect([...as.data.keys()].some(k => k.startsWith('echo:'))).toBe(false);
    expect(as.data.get('echo/share-draft')).toBe('another module, its own key');
    expect(as.data.get('mini:expenses')).toBe('another module, its own key');
    expect(next.persistGet('displayName', '')).toBe('Akash'); // MMKV still has it all
    expect(next.persistGet('chat:savedMessages', [])).toEqual([{ id: 'm1', text: 'private' }]);
  });

  it('is removed by itself at startup: nothing has to ask for it', async () => {
    const as = fakeAsync(legacy());
    const mmkv = await migrated(as);
    createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    await flush();
    expect([...as.data.keys()].some(k => k.startsWith('echo:'))).toBe(false);
    expect(as.data.get('mini:expenses')).toBe('another module, its own key');
  });

  it('is removed by "clear all data" itself, with no separate call', async () => {
    const as = fakeAsync(legacy());
    const mmkv = await migrated(as);
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    await p.purgeLegacyCopy(); // startup cleanup done; put the old copy back to simulate a leftover
    as.data.set('echo:displayName', JSON.stringify('Akash'));
    p.storage.clearAll();
    await flush();
    expect(as.data.has('echo:displayName')).toBe(false);
  });

  it('is removed once: the launch after that does not look at AsyncStorage at all', async () => {
    const as = fakeAsync(legacy());
    const mmkv = await migrated(as);
    await createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as }).purgeLegacyCopy();
    let loads = 0;
    const later = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => { loads++; return as; } });
    await later.purgeLegacyCopy();
    expect(loads).toBe(0);
  });

  it('a removal that fails is not marked done and is retried next launch, with MMKV still serving reads', async () => {
    const as = fakeAsync(legacy());
    const mmkv = await migrated(as);
    const flaky = { ...as, multiRemove: async () => { throw new Error('disk'); } };
    const failing = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => flaky });
    await failing.purgeLegacyCopy();
    expect(failing.persistGet('displayName', '')).toBe('Akash');
    expect(as.data.has('echo:displayName')).toBe(true);
    const retry = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    await retry.purgeLegacyCopy();
    expect(as.data.has('echo:displayName')).toBe(false);
  });

  it('"clear all data" under MMKV clears the old copy too and keeps the move marked, so nothing comes back', async () => {
    const as = fakeAsync(legacy());
    const mmkv = await migrated(as);
    const flaky = { ...as, multiRemove: async () => { throw new Error('disk'); } }; // the old copy survives this clear
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => flaky });
    p.storage.clearAll();
    await p.purgeLegacyCopy();
    expect(p.persistGet('displayName', 'gone')).toBe('gone');
    // Next launch: MMKV was wiped, but it must not fall back to the AsyncStorage copy that is still there.
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    expect(next.storageIsAsyncFallback).toBe(false);
    expect(next.persistGet('displayName', 'gone')).toBe('gone');
    expect(next.persistGet('chat:savedMessages', [])).toEqual([]);
    await next.purgeLegacyCopy(); // and the leftover is removed on that launch
    expect(as.data.has('echo:chat:savedMessages')).toBe(false);
  });

  it('"clear all data" in the launch that does the move clears AsyncStorage as it always did', async () => {
    const as = fakeAsync(legacy());
    const mmkv = fakeMMKV();
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    await p.storageHydrate();
    p.storage.clearAll();
    await flush();
    expect([...as.data.keys()].some(k => k.startsWith('echo:'))).toBe(false);
    const next = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    expect(next.persistGet('displayName', 'gone')).toBe('gone');
  });

  it('deleting a key under MMKV still uses MMKV 4 remove', async () => {
    const as = fakeAsync(legacy());
    const mmkv = await migrated(as);
    const p = createPersist({ loadMMKV: () => mmkv, loadAsyncStorage: () => as });
    p.persistDelete('displayName');
    expect(mmkv.data.has('displayName')).toBe(false);
    expect(mmkv.calls.remove).toBeGreaterThan(0);
  });
});
