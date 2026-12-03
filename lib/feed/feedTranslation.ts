/**
 * Feed text in the reader's content language, without making the feed wait for it.
 *
 * `translateFeedItems` used to send every page's prompts and responses to the
 * `i18n-translate` edge function (Gemini) and hold the page until the answer came
 * back. Measured from the dev machine, an edge function that does nothing but
 * reject the call already costs about 0.6 s; the model time comes on top, and it
 * ran for every page, every 30-second refetch and every like (a like invalidates
 * `['feed']`), against an AI quota the repo notes put at about 20 requests a day.
 * When the call failed, the reader waited for the failure and then got English.
 *
 * Now a page returns at once:
 *  1. Texts already translated are applied synchronously from a small on-device
 *     cache, so a post is never translated twice and a refetch costs nothing.
 *  2. Texts not translated yet are queued and sent in one batched request in the
 *     background. English shows meanwhile.
 *  3. When a batch lands, `onFeedTranslations` listeners fire, and
 *     `applyTranslationsToCaches` swaps the new text into the React Query caches
 *     that hold feed items, so the screen updates without a refetch.
 *
 * The cache is keyed by post and field and stores a hash of the English source,
 * so an edited post is translated again instead of showing the old translation.
 * It is capped (oldest first) because, unlike the interface strings in
 * lib/i18n/i18nRuntime.ts, the set of posts a reader scrolls through has no end.
 */
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { FeedItem } from '../../types';
import { persistDelete, persistGet, persistSet } from '../../store/persist';
import { supabase } from '../supabase';
import { APP_LANGUAGES } from '../i18n/languages';

export type ContentLanguage = { code: string; englishName: string };

type Field = 'prompt' | 'response' | 'coAuthorResponse';
const FIELDS: readonly Field[] = ['prompt', 'response', 'coAuthorResponse'];
const FIELD_TAG: Record<Field, string> = { prompt: 'p', response: 'r', coAuthorResponse: 'c' };

/** Translated texts kept per language. A page is up to 60 (20 posts x 3 fields), so this is several pages deep. */
export const MAX_CACHED_TEXTS = 500;
/** Lets the pages of one screen (a feed and its fallback, say) go out as one request. */
const BATCH_DELAY_MS = 40;
/** The edge function accepts 200 items; stay well under. */
const MAX_PER_REQUEST = 150;
/** After a failed or omitted translation, leave that text alone this long, so a refetch cannot start a retry storm against the quota. */
const RETRY_AFTER_MS = 5 * 60_000;
const FAILURE_MEMORY_LIMIT = 2000;

type CacheEntry = { hash: string; text: string };
type Wanted = { text: string; hash: string };

const storageKey = (code: string) => `feedTranslation:${code}`;
const keyFor = (id: string, field: Field) => `${id}:${FIELD_TAG[field]}`;

/** FNV-1a. Only has to notice that the English source changed, not resist anyone. */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${text.length}.${(h >>> 0).toString(36)}`;
}

// ---- cache (insertion order = age, oldest first) ----

const caches = new Map<string, Map<string, CacheEntry>>();

function cacheFor(code: string): Map<string, CacheEntry> {
  const existing = caches.get(code);
  if (existing) return existing;
  const cache = new Map<string, CacheEntry>();
  try {
    const saved = persistGet<unknown>(storageKey(code), []);
    if (Array.isArray(saved)) {
      for (const row of saved) {
        if (Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'string' && typeof row[2] === 'string') {
          cache.set(row[0], { hash: row[1], text: row[2] });
        }
      }
    }
  } catch {
    // Storage unavailable or corrupt: start empty, everything is translated again.
  }
  caches.set(code, cache);
  return cache;
}

function saveCache(code: string, cache: Map<string, CacheEntry>): void {
  try {
    persistSet(storageKey(code), [...cache].map(([key, entry]) => [key, entry.hash, entry.text]));
  } catch {
    // Not saving costs a repeat translation next launch, nothing else.
  }
}

// ---- applying what is already translated (synchronous) ----

function applyToItem(item: FeedItem, cache: Map<string, CacheEntry>): FeedItem {
  let patch: Partial<Record<Field, string>> | null = null;
  for (const field of FIELDS) {
    const source = item[field];
    if (typeof source !== 'string' || !source.trim()) continue;
    const hit = cache.get(keyFor(item.id, field));
    if (hit && hit.text !== source && hit.hash === textHash(source)) (patch ??= {})[field] = hit.text;
  }
  return patch ? { ...item, ...patch } : item;
}

/**
 * The same items with every already-translated text swapped in. Returns the very
 * same array when nothing changed, so a caller can tell. Safe to run on items
 * that were translated before: their text no longer matches the English hash, so
 * they are left alone.
 */
export function applyCachedTranslations(items: FeedItem[], code: string): FeedItem[] {
  const cache = cacheFor(code);
  if (cache.size === 0) return items;
  let changed = false;
  const out = items.map(item => {
    const next = applyToItem(item, cache);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? out : items;
}

// ---- translating what is missing (background) ----

const pending = new Map<string, { lang: ContentLanguage; wanted: Map<string, Wanted> }>();
const inflight = new Set<string>();
const failedAt = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(code: string) => void>();
/** Bumped by `clearFeedTranslations`, so a request that was already out cannot refill a wiped cache. */
let epoch = 0;

/** Called with the language code each time a batch of translations has been stored. */
export function onFeedTranslations(listener: (code: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const tokenFor = (code: string, key: string, hash: string) => `${code}|${key}|${hash}`;

function queueMissing(items: FeedItem[], lang: ContentLanguage): void {
  const cache = cacheFor(lang.code);
  const now = Date.now();
  for (const item of items) {
    for (const field of FIELDS) {
      const source = item[field];
      if (typeof source !== 'string' || !source.trim()) continue;
      const key = keyFor(item.id, field);
      const hash = textHash(source);
      const hit = cache.get(key);
      if (hit && hit.hash === hash) continue;
      const token = tokenFor(lang.code, key, hash);
      if (inflight.has(token)) continue;
      const failed = failedAt.get(token);
      if (failed !== undefined && now - failed < RETRY_AFTER_MS) continue;
      inflight.add(token);
      let entry = pending.get(lang.code);
      if (!entry) pending.set(lang.code, (entry = { lang, wanted: new Map() }));
      entry.wanted.set(key, { text: source, hash });
    }
  }
  if (pending.size > 0 && !timer) timer = setTimeout(() => { void flush(); }, BATCH_DELAY_MS);
}

async function flush(): Promise<void> {
  timer = null;
  const batches = [...pending.values()];
  pending.clear();
  for (const { lang, wanted } of batches) {
    const entries = [...wanted.entries()];
    for (let i = 0; i < entries.length; i += MAX_PER_REQUEST) {
      await translateChunk(lang, entries.slice(i, i + MAX_PER_REQUEST));
    }
  }
}

async function translateChunk(lang: ContentLanguage, chunk: [string, Wanted][]): Promise<void> {
  const items: Record<string, string> = {};
  for (const [key, wanted] of chunk) items[key] = wanted.text;
  const startedInEpoch = epoch;

  let translations: Record<string, unknown> = {};
  try {
    const { data, error } = await supabase.functions.invoke('i18n-translate', {
      body: { language: lang.code, languageName: lang.englishName, items },
    });
    if (!error && data && typeof data.translations === 'object' && data.translations) {
      translations = data.translations as Record<string, unknown>;
    }
  } catch {
    // English stays; the failure is remembered below.
  }

  // The data was wiped (sign-out) while this request was out: whoever asked is gone, so drop the answer.
  if (startedInEpoch !== epoch) return;

  const cache = cacheFor(lang.code);
  const now = Date.now();
  if (failedAt.size > FAILURE_MEMORY_LIMIT) failedAt.clear();
  let stored = 0;
  for (const [key, wanted] of chunk) {
    const token = tokenFor(lang.code, key, wanted.hash);
    inflight.delete(token);
    const text = translations[key];
    if (typeof text === 'string' && text.trim()) {
      cache.delete(key); // re-insert at the newest end
      cache.set(key, { hash: wanted.hash, text });
      failedAt.delete(token);
      stored++;
    } else {
      failedAt.set(token, now);
    }
  }
  if (stored === 0) return;

  while (cache.size > MAX_CACHED_TEXTS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  saveCache(lang.code, cache);
  for (const listener of [...listeners]) {
    try { listener(lang.code); } catch { /* one bad listener must not stop the rest */ }
  }
}

/**
 * Items ready to show now: cached translations applied, the rest queued for a
 * background translation. Never waits on the network.
 */
export function localizeFeedItems(items: FeedItem[], lang: ContentLanguage): FeedItem[] {
  if (items.length === 0) return items;
  const out = applyCachedTranslations(items, lang.code);
  queueMissing(items, lang);
  return out;
}

// ---- pushing late translations into the screens ----

/** Runs `apply` over a flat list or every page of an infinite query; undefined when nothing changed. */
function mapListShape(current: unknown, apply: (list: FeedItem[]) => FeedItem[]): unknown {
  if (Array.isArray(current)) {
    const next = apply(current as FeedItem[]);
    return next === current ? undefined : next;
  }
  const pages = (current as InfiniteData<FeedItem[]> | null | undefined)?.pages;
  if (Array.isArray(pages)) {
    let changed = false;
    const nextPages = pages.map(page => {
      if (!Array.isArray(page)) return page;
      const next = apply(page);
      if (next !== page) changed = true;
      return next;
    });
    return changed ? { ...(current as InfiniteData<FeedItem[]>), pages: nextPages } : undefined;
  }
  return undefined;
}

function isFeedItem(value: unknown): value is FeedItem {
  return !!value && typeof value === 'object' && typeof (value as FeedItem).id === 'string'
    && typeof (value as FeedItem).prompt === 'string' && typeof (value as FeedItem).response === 'string';
}

/**
 * Swap newly stored translations into every cache that holds feed items, in
 * place and without a refetch. Returning undefined from an updater tells React
 * Query to leave that query alone, so a cache with nothing to change keeps its
 * freshness clock.
 */
export function applyTranslationsToCaches(qc: QueryClient, code: string): void {
  const apply = (list: FeedItem[]) => applyCachedTranslations(list, code);

  qc.setQueriesData({ queryKey: ['feed'] }, (current: unknown) => mapListShape(current, apply));
  qc.setQueriesData({ queryKey: ['bookmarks'] }, (current: unknown) => mapListShape(current, apply));
  qc.setQueriesData({ queryKey: ['similar-echoes'] }, (current: unknown) => mapListShape(current, apply));

  // One echo opened by id (the Watch tab's pinned video).
  qc.setQueriesData({ queryKey: ['echo'] }, (current: unknown) => {
    if (!isFeedItem(current)) return undefined;
    const next = apply([current])[0];
    return next === current ? undefined : next;
  });

  // A profile's pinned echo is fetched by id, so it is translated; the profile's own echo list is not.
  qc.setQueriesData({ queryKey: ['profile'] }, (current: unknown) => {
    const bundle = current as { pinnedEcho?: unknown } | null | undefined;
    if (!bundle || typeof bundle !== 'object' || !isFeedItem(bundle.pinnedEcho)) return undefined;
    const next = apply([bundle.pinnedEcho])[0];
    return next === bundle.pinnedEcho ? undefined : { ...bundle, pinnedEcho: next };
  });
}

/**
 * Forget every translated text, in memory and on disk, and drop what is queued
 * or in flight. Run at sign-out (lib/core/localDataReset.ts): the cache holds
 * the text of posts the reader opened, which can include a private account's.
 * Listeners stay registered, because the query client outlives the session.
 */
export function clearFeedTranslations(): void {
  epoch++;
  if (timer) clearTimeout(timer);
  timer = null;
  const codes = new Set<string>([...caches.keys(), ...APP_LANGUAGES.map(l => l.code)]);
  caches.clear();
  pending.clear();
  inflight.clear();
  failedAt.clear();
  for (const code of codes) {
    try { persistDelete(storageKey(code)); } catch { /* nothing saved, or storage unavailable */ }
  }
}

/** Test only: forget everything this module holds in memory (saved copies stay, as after a restart). */
export function __resetFeedTranslationForTest(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  caches.clear();
  pending.clear();
  inflight.clear();
  failedAt.clear();
  listeners.clear();
  epoch = 0;
}
