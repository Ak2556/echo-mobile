import { randomUUID } from 'expo-crypto';

/**
 * The object name for one photo or video of a post, in the public `echo-media`
 * bucket.
 *
 * Feed media is served to anyone who holds the URL: an <Image source={{ uri }} />
 * cannot send credentials, so the worker's /media route cannot ask who is
 * looking. For a private account that URL is the only thing between a post's
 * pictures and people the owner has not approved. The name used to be the owner's
 * id, which is public, plus a millisecond timestamp, which anyone who knows
 * roughly when a post went up can walk through. A random part of 128 bits makes
 * the URL something that has to be handed over rather than found.
 *
 * Names written before this stay as they were; nothing parses the name (media
 * kind comes from the extension), so old and new sit side by side.
 */
export function echoMediaPath(
  uid: string,
  tag: string | number,
  ext: string,
  now: number = Date.now(),
  token: string = randomToken(),
): string {
  return `${uid}/${now}_${token}_${tag}.${ext}`;
}

function randomToken(): string {
  return randomUUID().replace(/-/g, '');
}
