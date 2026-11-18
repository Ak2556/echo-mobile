/**
 * Whether a profile screen may show its numbers yet.
 *
 * The profile bundle (counts and posts) is one request. While it is in flight, or after it fails,
 * the screen used to fall back to zeros and the local post list, which is empty for anyone whose
 * posts live on the server. So a dropped connection told a person with 32 posts that they had
 * none and invited them to "publish your first post". Seen on iOS, where an idle connection is
 * often lost (NSURLError -1005) just as the tab is opened.
 *
 * Anything already answered counts as ready, including a cached answer during a refetch and a
 * null answer (no such profile): those are real states. Only "nothing yet" is loading or failed.
 */
export type ProfileLoadState = 'ready' | 'loading' | 'failed';

export function profileLoadState(remote: boolean, data: unknown, isError: boolean): ProfileLoadState {
  if (!remote) return 'ready';
  if (data !== undefined) return 'ready';
  return isError ? 'failed' : 'loading';
}
