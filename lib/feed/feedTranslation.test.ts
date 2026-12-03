import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { FeedItem } from '../../types';

const { store, invoke } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  invoke: vi.fn(),
}));

vi.mock('../../store/persist', () => ({
  persistGet: (key: string, fallback: unknown) => (store.has(key) ? JSON.parse(store.get(key)!) : fallback),
  persistSet: (key: string, value: unknown) => { store.set(key, JSON.stringify(value)); },
  persistDelete: (key: string) => { store.delete(key); },
}));
vi.mock('../supabase', () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));

import {
  MAX_CACHED_TEXTS,
  __resetFeedTranslationForTest,
  applyCachedTranslations,
  applyTranslationsToCaches,
  clearFeedTranslations,
  localizeFeedItems,
  onFeedTranslations,
  textHash,
} from './feedTranslation';

const HI = { code: 'hi', englishName: 'Hindi' };

function post(id: string, prompt: string, response: string, coAuthorResponse?: string): FeedItem {
  return { id, prompt, response, ...(coAuthorResponse ? { coAuthorResponse } : {}) } as FeedItem;
}

/** The edge function's answer: every key it was asked for, prefixed so tests can tell it from English. */
function translateAll(prefix = 'HI:') {
  invoke.mockImplementation(async (_name: string, opts: { body: { items: Record<string, string> } }) => ({
    data: { translations: Object.fromEntries(Object.entries(opts.body.items).map(([k, v]) => [k, prefix + v])) },
    error: null,
  }));
}

/** Let the batch timer fire and the request finish. */
const settle = () => vi.advanceTimersByTimeAsync(60);

beforeEach(() => {
  vi.useFakeTimers();
  store.clear();
  invoke.mockReset();
  __resetFeedTranslationForTest();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('localizeFeedItems never waits for the network', () => {
  it('returns the English items synchronously even if the edge function never answers', () => {
    invoke.mockReturnValue(new Promise(() => {}));
    const items = [post('a', 'Prompt', 'Response')];
    const out = localizeFeedItems(items, HI);
    expect(out).toBe(items);
  });

  it('does not call the edge function on the calling path, only after the batch delay', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    expect(invoke).not.toHaveBeenCalled();
    await settle();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('sends one batched request for everything missing, keyed by post and field', async () => {
    translateAll();
    localizeFeedItems([post('a', 'A prompt', 'A response', 'A co-author'), post('b', 'B prompt', 'B response')], HI);
    await settle();
    expect(invoke).toHaveBeenCalledTimes(1);
    const [name, opts] = invoke.mock.calls[0] as [string, { body: { language: string; languageName: string; items: Record<string, string> } }];
    expect(name).toBe('i18n-translate');
    expect(opts.body.language).toBe('hi');
    expect(opts.body.languageName).toBe('Hindi');
    expect(opts.body.items).toEqual({
      'a:p': 'A prompt',
      'a:r': 'A response',
      'a:c': 'A co-author',
      'b:p': 'B prompt',
      'b:r': 'B response',
    });
  });

  it('skips empty and whitespace-only texts', async () => {
    translateAll();
    localizeFeedItems([post('a', '   ', 'Only response')], HI);
    await settle();
    const body = (invoke.mock.calls[0][1] as { body: { items: Record<string, string> } }).body;
    expect(Object.keys(body.items)).toEqual(['a:r']);
  });

  it('batches pages requested in the same moment into one request', async () => {
    translateAll();
    localizeFeedItems([post('a', 'p1', 'r1')], HI);
    localizeFeedItems([post('b', 'p2', 'r2')], HI);
    await settle();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('splits a very large batch under the edge function limit', async () => {
    translateAll();
    const many = Array.from({ length: 100 }, (_, i) => post(`id${i}`, `prompt ${i}`, `response ${i}`, `co ${i}`));
    localizeFeedItems(many, HI); // 300 texts
    await settle();
    expect(invoke).toHaveBeenCalledTimes(2);
    for (const call of invoke.mock.calls) {
      expect(Object.keys((call[1] as { body: { items: object } }).body.items).length).toBeLessThanOrEqual(150);
    }
  });
});

describe('what is already translated is applied at once', () => {
  it('returns translated text on the next call and asks for nothing again', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    invoke.mockClear();

    const out = localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    expect(out[0].prompt).toBe('HI:Prompt');
    expect(out[0].response).toBe('HI:Response');
    await settle();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('returns the same array when nothing is cached for it', () => {
    const items = [post('a', 'Prompt', 'Response')];
    expect(applyCachedTranslations(items, 'hi')).toBe(items);
  });

  it('keeps languages apart', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    expect(applyCachedTranslations([post('a', 'Prompt', 'Response')], 'hi')[0].prompt).toBe('HI:Prompt');
    expect(applyCachedTranslations([post('a', 'Prompt', 'Response')], 'bn')[0].prompt).toBe('Prompt');
  });

  it('translates an edited post again instead of showing the old translation', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Original')], HI);
    await settle();
    invoke.mockClear();

    const out = localizeFeedItems([post('a', 'Prompt', 'Edited')], HI);
    expect(out[0].prompt).toBe('HI:Prompt'); // unchanged field still translated
    expect(out[0].response).toBe('Edited'); // edited field is English until retranslated
    await settle();
    const body = (invoke.mock.calls[0][1] as { body: { items: Record<string, string> } }).body;
    expect(body.items).toEqual({ 'a:r': 'Edited' });
  });

  it('is safe to apply twice: already translated text is left alone', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    const once = applyCachedTranslations([post('a', 'Prompt', 'Response')], 'hi');
    const twice = applyCachedTranslations(once, 'hi');
    expect(twice).toBe(once);
    expect(twice[0].prompt).toBe('HI:Prompt');
  });

  it('survives a restart: the cache is read back from storage', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    __resetFeedTranslationForTest(); // the in-memory state is gone, the storage is not

    expect(applyCachedTranslations([post('a', 'Prompt', 'Response')], 'hi')[0].prompt).toBe('HI:Prompt');
  });

  it('ignores a corrupt saved cache', () => {
    store.set('feedTranslation:hi', '{"not":"a list"}');
    const items = [post('a', 'Prompt', 'Response')];
    expect(applyCachedTranslations(items, 'hi')).toBe(items);
  });
});

describe('failures cannot become a retry storm against the AI quota', () => {
  it('leaves English and does not ask again for five minutes, then tries once more', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'quota' } });
    const items = [post('a', 'Prompt', 'Response')];

    expect(localizeFeedItems(items, HI)).toBe(items);
    await settle();
    expect(invoke).toHaveBeenCalledTimes(1);

    // A like invalidates the feed and it refetches: the same post comes back.
    localizeFeedItems(items, HI);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(invoke).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    localizeFeedItems(items, HI);
    await settle();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('treats a thrown error like a failure', async () => {
    invoke.mockRejectedValue(new Error('network'));
    const items = [post('a', 'Prompt', 'Response')];
    localizeFeedItems(items, HI);
    await settle();
    expect(applyCachedTranslations(items, 'hi')).toBe(items);
    localizeFeedItems(items, HI);
    await settle();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('stores what the model returned and holds back only the keys it left out', async () => {
    invoke.mockResolvedValue({ data: { translations: { 'a:p': 'अनुवाद' } }, error: null });
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    const out = applyCachedTranslations([post('a', 'Prompt', 'Response')], 'hi');
    expect(out[0].prompt).toBe('अनुवाद');
    expect(out[0].response).toBe('Response');

    invoke.mockClear();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    expect(invoke).not.toHaveBeenCalled(); // the omitted key waits out its cooldown
  });

  it('does not ask for a text that is already being translated', async () => {
    let release: (v: unknown) => void = () => {};
    invoke.mockReturnValue(new Promise(resolve => { release = resolve; }));
    const items = [post('a', 'Prompt', 'Response')];
    localizeFeedItems(items, HI);
    await settle();
    expect(invoke).toHaveBeenCalledTimes(1);

    localizeFeedItems(items, HI); // a refetch while the first request is still out
    await settle();
    expect(invoke).toHaveBeenCalledTimes(1);
    release({ data: { translations: {} }, error: null });
  });
});

describe('the cache is bounded', () => {
  it('keeps the newest texts and drops the oldest past the cap', async () => {
    translateAll();
    const posts = Array.from({ length: 200 }, (_, i) => post(`id${i}`, `prompt ${i}`, `response ${i}`, `co ${i}`)); // 600 texts
    localizeFeedItems(posts, HI);
    await settle();

    const oldest = applyCachedTranslations([posts[0]], 'hi')[0];
    const newest = applyCachedTranslations([posts[199]], 'hi')[0];
    expect(oldest.prompt).toBe('prompt 0'); // evicted: back to English
    expect(newest.prompt).toBe('HI:prompt 199');

    const saved = JSON.parse(store.get('feedTranslation:hi')!) as unknown[];
    expect(saved.length).toBe(MAX_CACHED_TEXTS);
  });
});

describe('late translations reach the screens', () => {
  it('notifies listeners with the language once a batch is stored, and not on a failure', async () => {
    const heard: string[] = [];
    const off = onFeedTranslations(code => heard.push(code));

    invoke.mockResolvedValue({ data: null, error: { message: 'down' } });
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    expect(heard).toEqual([]);

    translateAll();
    localizeFeedItems([post('b', 'Prompt', 'Response')], HI);
    await settle();
    expect(heard).toEqual(['hi']);

    off();
    localizeFeedItems([post('c', 'Prompt', 'Response')], HI);
    await settle();
    expect(heard).toEqual(['hi']);
  });

  it('a throwing listener does not stop the others', async () => {
    const heard: string[] = [];
    onFeedTranslations(() => { throw new Error('boom'); });
    onFeedTranslations(code => heard.push(code));
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle();
    expect(heard).toEqual(['hi']);
  });

  it('swaps the translation into every cache that holds feed items, without a refetch', async () => {
    const qc = new QueryClient();
    onFeedTranslations(code => applyTranslationsToCaches(qc, code));
    translateAll();

    const english = () => post('a', 'Prompt', 'Response');
    // What the screens hold right after the page returned: English, because nothing was cached yet.
    const page = localizeFeedItems([english()], HI);
    qc.setQueryData(['feed', 'paginated', 'forYou'], { pages: [page, [post('z', 'Other', 'Other')]], pageParams: [undefined, 1] });
    qc.setQueryData(['feed', 'forYou'], [english()]);
    qc.setQueryData(['bookmarks'], [english()]);
    qc.setQueryData(['similar-echoes', 'x', 6], [english()]);
    qc.setQueryData(['echo', 'a'], english());
    qc.setQueryData(['profile', 'u1'], { user: { id: 'u1' }, echoes: [english()], pinnedEcho: english() });

    await settle();

    const infinite = qc.getQueryData<{ pages: FeedItem[][]; pageParams: unknown[] }>(['feed', 'paginated', 'forYou'])!;
    expect(infinite.pages[0][0].prompt).toBe('HI:Prompt');
    expect(infinite.pages[1][0].prompt).toBe('Other'); // not requested, not changed
    expect(infinite.pageParams).toEqual([undefined, 1]);
    expect(qc.getQueryData<FeedItem[]>(['feed', 'forYou'])![0].response).toBe('HI:Response');
    expect(qc.getQueryData<FeedItem[]>(['bookmarks'])![0].response).toBe('HI:Response');
    expect(qc.getQueryData<FeedItem[]>(['similar-echoes', 'x', 6])![0].response).toBe('HI:Response');
    expect(qc.getQueryData<FeedItem>(['echo', 'a'])!.response).toBe('HI:Response');
    const profile = qc.getQueryData<{ echoes: FeedItem[]; pinnedEcho: FeedItem }>(['profile', 'u1'])!;
    expect(profile.pinnedEcho.response).toBe('HI:Response');
    expect(profile.echoes[0].response).toBe('Response'); // a profile's own list was never translated
  });

  it('leaves a cache alone, and its freshness clock too, when it has nothing to change', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['feed', 'forYou'], [post('q', 'Nothing cached', 'for this')]);
    const before = qc.getQueryState(['feed', 'forYou'])!.dataUpdatedAt;
    const data = qc.getQueryData(['feed', 'forYou']);

    await vi.advanceTimersByTimeAsync(5_000);
    applyTranslationsToCaches(qc, 'hi');

    expect(qc.getQueryData(['feed', 'forYou'])).toBe(data);
    expect(qc.getQueryState(['feed', 'forYou'])!.dataUpdatedAt).toBe(before);
  });

  it('copes with caches that hold something else under the same roots', () => {
    const qc = new QueryClient();
    qc.setQueryData(['feed', 'meta'], { total: 3 });
    qc.setQueryData(['echo', 'b'], null);
    qc.setQueryData(['profile', 'u2'], null);
    qc.setQueryData(['profile', 'u3'], { user: { id: 'u3' }, echoes: [], pinnedEcho: null });
    expect(() => applyTranslationsToCaches(qc, 'hi')).not.toThrow();
    expect(qc.getQueryData(['feed', 'meta'])).toEqual({ total: 3 });
  });
});

describe('sign-out', () => {
  it('wipes the translated text from memory and from storage, for every language', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    localizeFeedItems([post('a', 'Prompt', 'Response')], { code: 'bn', englishName: 'Bengali' });
    await settle();
    expect(store.has('feedTranslation:hi')).toBe(true);
    expect(store.has('feedTranslation:bn')).toBe(true);

    clearFeedTranslations();

    expect([...store.keys()].filter(k => k.startsWith('feedTranslation:'))).toEqual([]);
    const items = [post('a', 'Prompt', 'Response')];
    expect(applyCachedTranslations(items, 'hi')).toBe(items);
    expect(applyCachedTranslations(items, 'bn')).toBe(items);
  });

  it('a translation that was still in flight cannot refill the cache afterwards', async () => {
    let release: (v: unknown) => void = () => {};
    invoke.mockReturnValue(new Promise(resolve => { release = resolve; }));
    const heard: string[] = [];
    onFeedTranslations(code => heard.push(code));
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    await settle(); // the request is out

    clearFeedTranslations(); // the person signs out
    release({ data: { translations: { 'a:p': 'अनुवाद', 'a:r': 'उत्तर' } }, error: null });
    await settle();

    const items = [post('a', 'Prompt', 'Response')];
    expect(applyCachedTranslations(items, 'hi')).toBe(items);
    expect(store.has('feedTranslation:hi')).toBe(false);
    expect(heard).toEqual([]);
  });

  it('drops what was queued but not yet sent', async () => {
    translateAll();
    localizeFeedItems([post('a', 'Prompt', 'Response')], HI);
    clearFeedTranslations();
    await settle();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps working for the next person who signs in on the same device', async () => {
    translateAll();
    clearFeedTranslations();
    localizeFeedItems([post('b', 'Prompt', 'Response')], HI);
    await settle();
    expect(applyCachedTranslations([post('b', 'Prompt', 'Response')], 'hi')[0].prompt).toBe('HI:Prompt');
  });
});

describe('textHash', () => {
  it('differs for different text and is stable for the same text', () => {
    expect(textHash('hello')).toBe(textHash('hello'));
    expect(textHash('hello')).not.toBe(textHash('hellp'));
    expect(textHash('')).toBe(textHash(''));
  });
});
