import { describe, expect, it } from 'vitest';
import { captionWithoutShownTags } from './captionTags';

// A post's hashtags are extracted from its own text, and the feed card shows the
// first three as chips under the media. A caption that ends in hashtags therefore
// showed them twice (on a card on the iPhone: "More loyal than Fake Humans .
// #loyality #dogs #newpost" on the photo, and the same three chips beneath it).

describe('captionWithoutShownTags', () => {
  it('drops a trailing run of hashtags that the chips already show', () => {
    expect(
      captionWithoutShownTags('More loyal than Fake Humans . #loyality #dogs #newpost', ['loyality', 'dogs', 'newpost']),
    ).toBe('More loyal than Fake Humans .');
  });

  it('leaves a hashtag that is part of a sentence alone', () => {
    expect(captionWithoutShownTags('I love #dogs so much', ['dogs'])).toBe('I love #dogs so much');
    expect(captionWithoutShownTags('Walk with #dogs.', ['dogs'])).toBe('Walk with #dogs.');
  });

  it('only drops the tags the chips show, so none disappears from the card', () => {
    // The chips show three; the fourth and fifth stay in the caption.
    expect(
      captionWithoutShownTags('Trip #a #b #c #d #e', ['a', 'b', 'c', 'd', 'e']),
    ).toBe('Trip #d #e');
  });

  it('matches without regard to case', () => {
    expect(captionWithoutShownTags('Nice #Dogs', ['dogs'])).toBe('Nice');
  });

  it('keeps the text when it is nothing but hashtags, rather than a blank caption', () => {
    expect(captionWithoutShownTags('#dogs #cats', ['dogs', 'cats'])).toBe('#dogs #cats');
  });

  it('handles the real post: the caption, five blank lines, then the tags', () => {
    expect(
      captionWithoutShownTags('More loyal than Fake Humans . \n\n\n\n\n#loyality #dogs #newpost', ['loyality', 'dogs', 'newpost']),
    ).toBe('More loyal than Fake Humans .');
  });

  it('handles accented tags and a newline before the tags', () => {
    expect(captionWithoutShownTags('Café morning\n#café #été', ['café', 'été'])).toBe('Café morning');
  });

  it('does nothing without hashtags or without text', () => {
    expect(captionWithoutShownTags('Plain caption', [])).toBe('Plain caption');
    expect(captionWithoutShownTags('Plain caption', undefined)).toBe('Plain caption');
    expect(captionWithoutShownTags('', ['x'])).toBe('');
    expect(captionWithoutShownTags(undefined, ['x'])).toBeUndefined();
  });

  it('does not touch a tag that is not among the extracted ones', () => {
    expect(captionWithoutShownTags('Hi #zzz', ['dogs'])).toBe('Hi #zzz');
  });
});
