// Sync key/value storage: MMKV, with an AsyncStorage-backed cache while a user's
// saved state is still being moved across, or when MMKV cannot load.
//
// react-native-mmkv 4 (Nitro) has no `MMKV` class, only `createMMKV`. This module
// called the v3 constructor, which always threw; the catch swallowed it and every
// build, including production, ran on the AsyncStorage fallback: each cold start
// waited for an async load, and until it finished the store showed defaults.
//
// Moving to MMKV must not lose what people already have saved (settings, consent,
// the offline outbox). So the first launch on a build that can use MMKV still runs
// on the AsyncStorage path, exactly as before, but mirrors every write into MMKV.
// Once AsyncStorage has been read, everything is copied across and a marker is
// set. From the next launch MMKV is read synchronously and AsyncStorage is not
// touched, apart from one thing: the copy the move left behind is removed (see
// purgeLegacyCopy). Left in place it would outlive sign-out and "clear all data",
// which now reach MMKV only, and a cleared MMKV would fall back to reading it.
// The cost is that a rollback to a build without MMKV, after that launch, starts
// from empty saved state.

interface SyncStorage {
  getString: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
  delete: (key: string) => void;
  clearAll: () => void;
}

/** What this module needs of an MMKV 4 instance. */
export interface MMKVInstance {
  getString: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
  remove: (key: string) => boolean;
  clearAll: () => void;
}

interface AsyncBackedStorage extends SyncStorage {
  /** Seed the cache from a hydration read without echoing back to AsyncStorage. */
  _seed: (key: string, value: string) => void;
  _entries: () => [string, string][];
}

const ASYNC_PREFIX = 'echo:';
/** Set in MMKV once every saved value has been copied over from AsyncStorage. */
const MIGRATED_KEY = '__echo_async_migrated__';
/** Set in MMKV once the AsyncStorage copy the move left behind has been removed. */
const LEGACY_PURGED_KEY = '__echo_legacy_purged__';

interface AsyncKV {
  setItem: (k: string, v: string) => Promise<void>;
  removeItem: (k: string) => Promise<void>;
  multiRemove: (ks: string[]) => Promise<void>;
  getAllKeys: () => Promise<readonly string[]>;
  multiGet: (ks: readonly string[]) => Promise<readonly [string, string | null][]>;
}

export interface PersistDeps {
  /** An MMKV instance, or null when it cannot load (Expo Go, a build without the module). */
  loadMMKV: () => MMKVInstance | null;
  /** AsyncStorage, or null when it is not available (then the cache is memory only). */
  loadAsyncStorage: () => AsyncKV | null;
}

function wrapMMKV(m: MMKVInstance | null): SyncStorage | null {
  if (!m) return null;
  return {
    getString: (k) => m.getString(k),
    set: (k, v) => m.set(k, v),
    delete: (k) => { m.remove(k); },
    clearAll: () => m.clearAll(),
  };
}

export function createPersist(deps: PersistDeps) {
  const mmkv = wrapMMKV(deps.loadMMKV());
  const useMMKV = !!mmkv && mmkv.getString(MIGRATED_KEY) === '1';

  // Lazily resolved so importing this module never pulls the native module.
  let asyncStore: AsyncKV | null | undefined;
  const getAsync = (): AsyncKV | null => {
    if (asyncStore === undefined) {
      try { asyncStore = deps.loadAsyncStorage(); } catch { asyncStore = null; }
    }
    return asyncStore;
  };

  function makeAsyncBackedStorage(mirror: SyncStorage | null): AsyncBackedStorage {
    const cache = new Map<string, string>();
    // Keys written this session. A value read back from AsyncStorage is older than
    // one written while it was loading, so it must not overwrite it.
    const written = new Set<string>();
    const safely = (fn: () => void) => { try { fn(); } catch { /* the mirror is best effort */ } };
    return {
      getString: (k) => cache.get(k),
      set: (k, v) => {
        cache.set(k, v); written.add(k);
        void getAsync()?.setItem(ASYNC_PREFIX + k, v).catch(() => {});
        if (mirror) safely(() => mirror.set(k, v));
      },
      delete: (k) => {
        cache.delete(k); written.add(k);
        void getAsync()?.removeItem(ASYNC_PREFIX + k).catch(() => {});
        if (mirror) safely(() => mirror.delete(k));
      },
      clearAll: () => {
        const keys = [...cache.keys()];
        cache.clear(); written.clear();
        void getAsync()?.multiRemove(keys.map((k) => ASYNC_PREFIX + k)).catch(() => {});
        if (mirror) safely(() => mirror.clearAll());
      },
      _seed: (k, v) => { if (!written.has(k)) cache.set(k, v); },
      _entries: () => [...cache.entries()],
    };
  }

  /**
   * Remove the AsyncStorage copy the move left behind. Once MMKV is the source of
   * truth nothing reads it and nothing clears it, so sign-out and "clear all data"
   * would leave the last account's saved state on disk. Only our own key prefix is
   * touched (other modules keep their own AsyncStorage keys). Runs once: the flag
   * is set only after the removal worked, so a failure is retried next launch.
   * Only ever called when MMKV is the source of truth, so the data it removes has
   * already been copied across.
   */
  let legacyPurge: Promise<void> | null = null;
  function purgeLegacyCopy(): Promise<void> {
    if (!mmkv || mmkv.getString(LEGACY_PURGED_KEY) === '1') return Promise.resolve();
    if (!legacyPurge) {
      legacyPurge = (async () => {
        const AS = getAsync();
        if (!AS) return;
        try {
          const keys = (await AS.getAllKeys()).filter((k) => k.startsWith(ASYNC_PREFIX));
          if (keys.length > 0) await AS.multiRemove(keys);
          mmkv.set(LEGACY_PURGED_KEY, '1');
        } catch {
          legacyPurge = null; // not marked: the next launch tries again
        }
      })();
    }
    return legacyPurge;
  }

  const asyncBacked = useMMKV ? null : makeAsyncBackedStorage(mmkv);

  // Under MMKV, "clear all data" also has to keep the move marked as done and drop
  // the old copy. clearAll wipes the markers along with everything else; without
  // this the next launch would take the AsyncStorage path and read the old copy back.
  const mmkvStorage: SyncStorage | null = mmkv && useMMKV
    ? {
        ...mmkv,
        clearAll: () => {
          mmkv.clearAll();
          try {
            mmkv.set(MIGRATED_KEY, '1');
            legacyPurge = null;
            void purgeLegacyCopy();
          } catch { /* clearing must not fail because the bookkeeping did */ }
        },
      }
    : null;
  const storage: SyncStorage = useMMKV ? (mmkvStorage as SyncStorage) : (asyncBacked as SyncStorage);

  /** True while running on the AsyncStorage path (first launch after the move, or MMKV unavailable). */
  const storageIsAsyncFallback = !useMMKV;

  // The first launch that finds the move already done removes the old copy.
  if (useMMKV) void purgeLegacyCopy();

  /** Everything the cache holds goes into MMKV, then the marker says it is safe to switch. */
  function completeMigration(): void {
    if (!mmkv || !asyncBacked) return;
    try {
      for (const [k, v] of asyncBacked._entries()) mmkv.set(k, v);
      mmkv.set(MIGRATED_KEY, '1');
    } catch { /* not marked: the next launch tries again */ }
  }

  async function readSnapshot(): Promise<boolean> {
    const AS = getAsync();
    if (!AS || !asyncBacked) return true; // nothing to read
    try {
      const keys = (await AS.getAllKeys()).filter((k) => k.startsWith(ASYNC_PREFIX));
      if (keys.length === 0) return true;
      const pairs = await AS.multiGet(keys);
      for (const [k, v] of pairs) if (v != null) asyncBacked._seed(k.slice(ASYNC_PREFIX.length), v);
      return true;
    } catch {
      return false; // do not mark the move done on a partial read
    }
  }

  let hydration: Promise<void> | null = null;

  /**
   * Load the AsyncStorage snapshot into the sync cache, then (when MMKV is there)
   * copy it across for next time. No-op once MMKV is the source of truth. Call at
   * startup, then re-read persisted state (see the store's rehydrate). Runs once.
   */
  function storageHydrate(): Promise<void> {
    if (!asyncBacked) return Promise.resolve();
    if (!hydration) {
      hydration = readSnapshot().then((ok) => {
        if (ok) completeMigration();
        else hydration = null; // allow a retry
      });
    }
    return hydration;
  }

  function persistGet<T>(key: string, fallback: T): T {
    const raw = storage.getString(key);
    if (!raw) return fallback;
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }

  function persistSet<T>(key: string, value: T): void {
    storage.set(key, JSON.stringify(value));
  }

  function persistDelete(key: string): void {
    storage.delete(key);
  }

  return { storage, storageIsAsyncFallback, storageHydrate, purgeLegacyCopy, persistGet, persistSet, persistDelete };
}

function loadMMKV(): MMKVInstance | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createMMKV } = require('react-native-mmkv');
    const instance = createMMKV({ id: 'echo' }) as MMKVInstance;
    // Touch it once so a lazy/broken native binding fails here (-> fallback)
    // rather than silently later.
    instance.getString('__probe__');
    return instance;
  } catch {
    return null;
  }
}

function loadAsyncStorage(): AsyncKV | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-async-storage/async-storage').default as AsyncKV;
  } catch {
    return null;
  }
}

const impl = createPersist({ loadMMKV, loadAsyncStorage });

/** True when running on the AsyncStorage path (first launch after the move, or MMKV unavailable). */
export const storageIsAsyncFallback = impl.storageIsAsyncFallback;

export const storage = impl.storage;

export const storageHydrate = impl.storageHydrate;

export function persistGet<T>(key: string, fallback: T): T {
  return impl.persistGet(key, fallback);
}

export function persistSet<T>(key: string, value: T): void {
  impl.persistSet(key, value);
}

export function persistDelete(key: string): void {
  impl.persistDelete(key);
}
