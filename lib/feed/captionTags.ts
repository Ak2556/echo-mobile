/** How many of a post's hashtags the feed card shows as chips under the media. */
export const SHOWN_HASHTAG_CHIPS = 3;

/**
 * The caption without the hashtags the card already shows as chips.
 *
 * A post's hashtags are extracted from its own text (extractHashtags), and the
 * feed card lists the first few of them as chips under the media. A caption that
 * ends in hashtags, the usual way people write them, therefore showed each one
 * twice: once inside the caption, once as a chip.
 *
 * Only a trailing run of hashtags is touched, and only the ones the chips show.
 * A hashtag in the middle of a sentence stays where it reads, a tag the chips do
 * not show stays in the caption so it is not lost, and a caption that is nothing
 * but hashtags is returned whole rather than blank.
 *
 * Same tag alphabet as extractHashtags, and a trailing run must end the text, so
 * "#dogs." (with the full stop) is a sentence ending and is left alone.
 */
export function captionWithoutShownTags(
  text: string | undefined,
  hashtags: readonly string[] | undefined,
  shown: number = SHOWN_HASHTAG_CHIPS,
): string | undefined {
  if (!text || !hashtags || hashtags.length === 0) return text;

  const visible = new Set(hashtags.slice(0, shown).map(tag => tag.toLowerCase()));

  // The leading space lets a run that begins the text match like any other.
  const padded = ` ${text}`;
  const run = padded.match(/(?:\s+#[\wÀ-ɏ]+)+\s*$/);
  if (!run || run.index === undefined) return text;

  const tags = run[0].trim().split(/\s+/);
  const kept = tags.filter(tag => !visible.has(tag.slice(1).toLowerCase()));
  if (kept.length === tags.length) return text; // nothing here is shown as a chip

  const body = padded.slice(1, run.index).trimEnd();
  const result = [body, ...kept].filter(Boolean).join(' ');
  return result.trim() ? result : text;
}
