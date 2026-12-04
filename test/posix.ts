import { sep } from 'node:path';

/**
 * A repo-relative path written with forward slashes, whatever the platform.
 *
 * The guard tests walk the source tree and compare each file to an allowlist
 * keyed by `lib/e2ee/messages.ts`. `path.relative` and `path.join` return
 * `lib\e2ee\messages.ts` on Windows, so on the Windows PC every allowlist
 * lookup missed, every `endsWith('components/ui/BackButton.tsx')` failed to
 * match, and thirteen guards reported offenders that were not there. CI runs on
 * Ubuntu, where `sep` is already `/`, so this is a no-op there.
 *
 * Normalise where a path becomes a string to compare or print, not where it is
 * read from disk: Node accepts forward slashes on Windows, so a normalised path
 * still opens.
 */
export const posix = (p: string): string => p.split(sep).join('/');
