import { describe, expect, it } from 'vitest';
import { embeddingTextFor } from './embeddingText';

const base = { title: null, prompt: '', response: '' };

describe('embeddingTextFor', () => {
  it('is the post\'s words, exactly as before, when it has any', () => {
    expect(embeddingTextFor({ title: 'T', prompt: 'P', response: 'R' })).toBe('T\n\nP\n\nR');
    expect(embeddingTextFor({ title: null, prompt: 'P', response: '', conversation_snapshot: [{ content: 'c1' }, { content: null }] }))
      .toBe('P\n\n\n\nc1');
    expect(embeddingTextFor({ title: 'x'.repeat(7000), prompt: '', response: '' })).toHaveLength(6000);
  });

  // 2026-12-03: uncaptioned media now saves an empty caption instead of 'Photo post'.
  it('falls back to the alt text of an uncaptioned photo', () => {
    expect(embeddingTextFor({ ...base, media_alt: ['a dog on a beach', '  ', null], media_urls: ['https://x/a.jpg'] }))
      .toBe('a dog on a beach');
  });

  it('otherwise keeps the words the post used to be saved with, so its vector does not change', () => {
    expect(embeddingTextFor({ ...base, media_urls: ['https://x/a.jpg', 'https://x/b.png'] })).toBe('Photo post');
    expect(embeddingTextFor({ ...base, media_urls: ['https://x/a.jpg', 'https://x/c.mp4'] })).toBe('Photo post');
    expect(embeddingTextFor({ ...base, media_urls: ['https://x/c.mp4'] })).toBe('Video post');
    expect(embeddingTextFor({ ...base, media_urls: ['https://x/c.m3u8?sig=1'] })).toBe('Video post');
  });

  it('is empty for a post with no words and no media, as before', () => {
    expect(embeddingTextFor(base)).toBe('');
    expect(embeddingTextFor({ ...base, media_urls: [] })).toBe('');
  });
});
