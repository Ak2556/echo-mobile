import type { QueryClient } from '@tanstack/react-query';
import { mmkvPersister } from './queryPersister';
import { persistGet, persistSet } from '../../store/persist';
import { clearMoodData } from '../retention/mood';
import { clearFeedTranslations } from '../feed/feedTranslation';

/**
 * Wiping the previous user's data off the device at sign-out.
 *
 * Clearing the Zustand stores was never enough. Server data persisted by
 * TanStack Query lives in MMKV, and direct message bodies live in WatermelonDB
 * — neither is encrypted, and neither was touched by SIGNED_OUT. A shared or
 * resold device therefore kept the last account's messages on disk
 * indefinitely.
 *
 * Every step is independently guarded: sign-out must complete even if one of
 * these fails, because a user who cannot sign out is a worse outcome than a
 * cache that outlives the session by one launch.
 */

let queryClient: QueryClient | null = null;

/** Registered from the root layout, which owns the client. Importing the
 *  layout here instead would be circular — it renders the auth listener. */
export function registerQueryClient(client: QueryClient): void {
  queryClient = client;
}

export async function clearLocalUserData(): Promise<void> {
  // In-memory first. Clearing only the persisted copy would let the live cache
  // write itself straight back out.
  try {
    queryClient?.clear();
  } catch { /* a cache that will not clear must not block sign-out */ }

  try {
    await mmkvPersister.removeClient();
  } catch { /* ditto */ }

  try {
    // The mood check-in and the answer about sharing a tone belong to the
    // person, not the phone.
    clearMoodData();
  } catch { /* ditto */ }

  try {
    // Translated post text kept so a post is only translated once (lib/feed/feedTranslation.ts).
    clearFeedTranslations();
  } catch { /* ditto */ }

  try {
    // Required lazily: WatermelonDB pulls a native adapter that throws on
    // import under node, which would take every test in this file's import
    // graph down with it.
    await resetLocalDatabase();
  } catch { /* no local DB on this platform, or nothing to reset */ }
}

async function resetLocalDatabase(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { database } = require('../database');
  await database.write(async () => {
    await database.unsafeResetDatabase();
  });
}

const LEGACY_DM_STORE_PURGED = 'db:legacyDmStorePurged_v1';

/**
 * Remove the direct messages the retired WatermelonDB sync copied onto this
 * device. That sync polled every minute and wrote each DM, unencrypted, into a
 * local table nothing read; it is gone, but installs that ran it still hold
 * the rows. Runs once per install; a failure is retried on the next launch.
 */
export async function purgeLegacyMessageStore(): Promise<void> {
  if (persistGet<boolean>(LEGACY_DM_STORE_PURGED, false)) return;
  try {
    await resetLocalDatabase();
    persistSet(LEGACY_DM_STORE_PURGED, true);
  } catch { /* no local DB on this platform yet; try again next launch */ }
}
