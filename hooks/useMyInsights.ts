import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchMyInsights } from '../lib/supabaseEchoApi';
import { deviceTimeZone, type InsightWindow } from '../lib/insights/insights';
import { isSupabaseRemote } from '../lib/core/remoteConfig';

/**
 * Your own insights for the last `days` days. Each window is its own cache entry, so flipping
 * between 7, 30 and 90 days is instant after the first look, and the previous window stays on
 * screen while a new one loads instead of flashing a spinner.
 */
export function useMyInsights(days: InsightWindow) {
  const timeZone = deviceTimeZone();
  return useQuery({
    queryKey: ['insights', 'me', days, timeZone],
    queryFn: () => fetchMyInsights(days, timeZone),
    enabled: isSupabaseRemote(),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}
