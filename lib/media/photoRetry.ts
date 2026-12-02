/**
 * What to do when a photo in the feed fails to download.
 *
 * expo-image tries a download once. On Android that is Glide over a stock OkHttp client, whose reads
 * time out after 10 seconds; one stalled read on a weak signal, a dropped connection or a 5xx ends the
 * request, and the view keeps its background colour and does nothing else: no retry, no error state.
 * The tile stayed a flat tint until the cell happened to be recycled, which reads as "some posts load
 * and some do not", and the posts that did not were the ones that hit a bad second.
 *
 * So a failed photo is asked for again, quietly, a few times with longer waits (a signal that comes
 * back in a few seconds is the common case, so the first retry is short), and then the tile says it
 * could not load and can be tapped. Kept pure so the schedule can be tested without a clock.
 */

/** The wait before each quiet retry: the first after 1.5 s, the last after 25 s. */
export const PHOTO_RETRY_DELAYS_MS: readonly number[] = [1500, 4000, 10_000, 25_000];

/**
 * How long to wait before the next retry after `failures` failures in a row, or null once the quiet
 * retries are used up and it is the person's turn.
 */
export function photoRetryDelay(failures: number, delays: readonly number[] = PHOTO_RETRY_DELAYS_MS): number | null {
  if (!Number.isInteger(failures) || failures < 0 || failures >= delays.length) return null;
  return delays[failures];
}
