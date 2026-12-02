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
// touched. AsyncStorage keeps its (current) copy, so a rollback loses nothing it
// had before the move.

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

  const asyncBacked = useMMKV ? null : makeAsyncBackedStorage(mmkv);
  const storage: SyncStorage = useMMKV ? (mmkv as SyncStorage) : (asyncBacked as SyncStorage);

  /** True while running on the AsyncStorage path (first launch after the move, or MMKV unavailable). */
  const storageIsAsyncFallback = !useMMKV;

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

  return { storage, storageIsAsyncFallback, storageHydrate, persistGet, persistSet, persistDelete };
}

/** One thing openMMKV tried, kept so the reason MMKV did or did not start can be read back. */
export interface MMKVOpenStep {
  step: 'default' | 'path' | 'documents';
  ok: boolean;
  detail?: string;
}

export interface MMKVOpenDeps {
  /** react-native-mmkv's createMMKV. May throw. Mutates the config it is given. */
  createMMKV: (config: { id: string; path?: string }) => MMKVInstance;
  /** A folder inside this app to keep the file in when the default one is unusable. May throw. */
  fallbackPath: () => string | null;
  /** Told once when the default location failed, so the fallback is never silent. */
  onFallback?: (reason: unknown) => void;
  /** Handed every step, and the instance (null when none opened), once opening is over. */
  report?: (steps: MMKVOpenStep[], instance: MMKVInstance | null) => void;
}

const MAX_DETAIL = 240;
function errorText(e: unknown): string {
  const message = typeof e === 'object' && e !== null && 'message' in e ? (e as { message: unknown }).message : e;
  return String(message).slice(0, MAX_DETAIL);
}

/**
 * Open the MMKV file, or null when it cannot be opened at all.
 *
 * react-native-mmkv 4 on iOS keeps the file in the App Group container named by
 * AppGroupIdentifier in Info.plist, and `createMMKV` throws when the app is not
 * entitled to that group. That happened on a real iPhone (a simulator never
 * enforces entitlements, so it never showed there) and the old loader turned the
 * throw into "no MMKV": the app stayed on AsyncStorage without a trace.
 *
 * So the default location is tried first, which keeps every build that can use
 * the group on the file it already has, and only a failure there retries once with
 * an explicit folder inside the app, which skips the app-group lookup entirely.
 * Each attempt gets its own config object because createMMKV writes the app-group
 * path into the one it is given before it throws.
 *
 * A release build prints no JS logs and a device build cannot be attached to, so
 * every step is reported with its real error: the retry also left no file on the
 * phone, and with nothing recorded there was no way to tell why.
 */
export function openMMKV(deps: MMKVOpenDeps): MMKVInstance | null {
  const steps: MMKVOpenStep[] = [];
  const finish = (result: MMKVInstance | null): MMKVInstance | null => {
    try { deps.report?.(steps, result); } catch { /* reporting is best effort */ }
    return result;
  };
  const attempt = (config: { id: string; path?: string }): MMKVInstance => {
    const instance = deps.createMMKV(config);
    // Touch it once so a lazy/broken native binding fails here (-> fallback)
    // rather than silently later.
    instance.getString('__probe__');
    return instance;
  };

  let firstError: unknown;
  try {
    const instance = attempt({ id: 'echo' });
    steps.push({ step: 'default', ok: true });
    return finish(instance);
  } catch (e) {
    firstError = e;
    steps.push({ step: 'default', ok: false, detail: errorText(e) });
  }

  let path: string | null = null;
  try {
    path = deps.fallbackPath();
  } catch (e) {
    steps.push({ step: 'path', ok: false, detail: errorText(e) });
    return finish(null);
  }
  if (!path) {
    steps.push({ step: 'path', ok: false, detail: 'no folder' });
    return finish(null);
  }
  steps.push({ step: 'path', ok: true, detail: path.slice(0, MAX_DETAIL) });

  try {
    const instance = attempt({ id: 'echo', path });
    steps.push({ step: 'documents', ok: true });
    try { deps.onFallback?.(firstError); } catch { /* reporting is best effort */ }
    return finish(instance);
  } catch (e) {
    steps.push({ step: 'documents', ok: false, detail: errorText(e) });
    return finish(null);
  }
}

/**
 * `<Documents>/mmkv`, the folder react-native-mmkv itself defaults to, from the
 * document directory as expo-file-system reports it ("file:///.../Documents/").
 * MMKV wants a plain path, not a URI.
 */
export function mmkvFolderFromDocumentUri(uri: string): string | null {
  if (typeof uri !== 'string') return null;
  let dir = uri.replace(/^file:\/\//, '');
  try { dir = decodeURIComponent(dir); } catch { /* keep it as given */ }
  dir = dir.replace(/\/+$/, '');
  return dir.startsWith('/') ? `${dir}/mmkv` : null;
}

function documentsMmkvPath(): string | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Paths } = require('expo-file-system');
  const uri = Paths.document.uri;
  const folder = mmkvFolderFromDocumentUri(uri);
  if (!folder) throw new Error(`document uri not usable: ${String(uri)}`);
  return folder;
}

/** Where the outcome is kept, outside the `echo:` keys so hydration never copies it into MMKV. */
export const MMKV_OPEN_DIAG_KEY = '__echo_diag_mmkv_open__';

/** Set inside MMKV once an outcome has been recorded, so a working start records itself once, not every launch. */
export const MMKV_OPEN_RECORDED_KEY = '__echo_diag_mmkv_open_recorded__';

/**
 * What to keep of an open attempt, or null when it is already on record.
 *
 * Recording only failures would make "opened fine" indistinguishable from "this
 * code never ran", so a start that works is recorded once too. The flag for that
 * lives inside MMKV itself, so a healthy cold start makes no AsyncStorage call at
 * all after the first; a start that did not open MMKV has no flag and records
 * every time, but is on AsyncStorage anyway. The result is a small JSON string,
 * short enough to sit inline in AsyncStorage's manifest so it can be read back
 * from the device.
 */
export function mmkvOpenDiagnostic(
  steps: readonly MMKVOpenStep[],
  alreadyRecorded: boolean,
  now: number = Date.now(),
): string | null {
  if (alreadyRecorded) return null;
  return JSON.stringify({ at: now, steps });
}

function loadMMKV(): MMKVInstance | null {
  return openMMKV({
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    createMMKV: (config) => require('react-native-mmkv').createMMKV(config) as MMKVInstance,
    fallbackPath: documentsMmkvPath,
    onFallback: (reason) => {
      console.warn('[persist] MMKV could not use its default location; using Documents/mmkv instead:', reason);
    },
    report: (steps, instance) => {
      let recorded = false;
      try { recorded = !!instance && instance.getString(MMKV_OPEN_RECORDED_KEY) === '1'; } catch { recorded = false; }
      const diagnostic = mmkvOpenDiagnostic(steps, recorded);
      if (!diagnostic) return;
      try { instance?.set(MMKV_OPEN_RECORDED_KEY, '1'); } catch { /* best effort */ }
      void loadAsyncStorage()?.setItem(MMKV_OPEN_DIAG_KEY, diagnostic).catch(() => {});
    },
  });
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
