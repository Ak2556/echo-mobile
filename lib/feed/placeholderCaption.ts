/**
 * Captions the app used to write for a photo or video posted without one.
 *
 * Until 2026-12 a media post with an empty caption was saved with the literal
 * text 'Photo post' or 'Video post' as its prompt, and the remote insert copied
 * it into `title` too. Every screen then showed it as if the author had written
 * it: the feed caption, the profile grid tile title, the thread title and the
 * notification preview. New posts save an empty caption instead; rows written
 * before that still carry the placeholder, so readers drop it here.
 */
const PLACEHOLDER_CAPTIONS: ReadonlySet<string> = new Set(['Photo post', 'Video post']);

export function isPlaceholderCaption(text: string | null | undefined): boolean {
  return !!text && PLACEHOLDER_CAPTIONS.has(text.trim());
}

/** The caption as the author wrote it: '' for an old placeholder, otherwise the text unchanged. */
export function withoutPlaceholderCaption(text: string | null | undefined): string {
  if (text == null) return '';
  return isPlaceholderCaption(text) ? '' : text;
}

/**
 * The same, for an optional field: undefined stays undefined (so `a ?? b` falls
 * through as before) and a placeholder becomes undefined too.
 */
export function optionalWithoutPlaceholder(text: string | undefined): string | undefined {
  return isPlaceholderCaption(text) ? undefined : text;
}
