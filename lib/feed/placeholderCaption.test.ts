import { describe, it, expect } from 'vitest';
import { isPlaceholderCaption, withoutPlaceholderCaption, optionalWithoutPlaceholder } from './placeholderCaption';

describe('placeholder captions', () => {
  it('recognises the two captions old clients saved for uncaptioned media', () => {
    expect(isPlaceholderCaption('Photo post')).toBe(true);
    expect(isPlaceholderCaption('Video post')).toBe(true);
    expect(isPlaceholderCaption('  Photo post ')).toBe(true);
  });

  it('leaves real captions alone, including ones that merely contain the words', () => {
    expect(isPlaceholderCaption('Photo post from the hills')).toBe(false);
    expect(isPlaceholderCaption('photo post')).toBe(false);
    expect(isPlaceholderCaption('')).toBe(false);
    expect(isPlaceholderCaption(undefined)).toBe(false);
    expect(isPlaceholderCaption(null)).toBe(false);
  });

  it('blanks a placeholder and keeps any other text unchanged', () => {
    expect(withoutPlaceholderCaption('Photo post')).toBe('');
    expect(withoutPlaceholderCaption('Video post')).toBe('');
    expect(withoutPlaceholderCaption('Happy anniversary')).toBe('Happy anniversary');
    expect(withoutPlaceholderCaption(undefined)).toBe('');
  });

  it('keeps an optional field optional so ?? still falls through', () => {
    expect(optionalWithoutPlaceholder('Photo post')).toBeUndefined();
    expect(optionalWithoutPlaceholder(undefined)).toBeUndefined();
    expect(optionalWithoutPlaceholder('Trilokinath Dham')).toBe('Trilokinath Dham');
  });
});
