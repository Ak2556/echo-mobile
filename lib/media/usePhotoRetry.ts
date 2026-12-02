import { useCallback, useEffect, useRef, useState } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { photoRetryDelay } from './photoRetry';

interface RetryState {
  /** The photo this state belongs to. */
  uri: string;
  /** Bumps on every retry. It is the image's `key`, so a retry is a new request, not the same view told again. */
  generation: number;
  /** Failures since the photo last loaded; picks how long the next wait is. */
  failures: number;
  /** The quiet retries are used up: the tile asks the person. */
  failed: boolean;
}

const fresh = (uri: string): RetryState => ({ uri, generation: 0, failures: 0, failed: false });

/**
 * Gives a feed photo the second chance expo-image does not (see photoRetry.ts).
 *
 * `uri` can change under it: a recycled list cell is handed another post's photo, and what the last one
 * had been through is not this one's, nor is a retry that was waiting for it.
 */
export function usePhotoRetry(uri: string) {
  const [state, setState] = useState<RetryState>(() => fresh(uri));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = state.uri === uri ? state : fresh(uri);

  const cancel = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
  }, []);

  // A retry waiting for a photo this hook has moved off, or been unmounted from, has nothing to do.
  useEffect(() => cancel, [uri, cancel]);

  /** The image reported a failure. Asks again after the next wait, or gives up and shows the tap-to-retry tile. */
  const onError = () => {
    if (timer.current) return; // one retry at a time, whatever the number of error events
    const delay = photoRetryDelay(current.failures);
    if (delay === null) { setState({ ...current, failed: true }); return; }
    timer.current = setTimeout(() => {
      timer.current = null;
      setState(s => {
        const base = s.uri === uri ? s : fresh(uri);
        return { ...base, generation: base.generation + 1, failures: base.failures + 1, failed: false };
      });
    }, delay);
  };

  /** The image loaded: the next failure starts the waits over. Costs nothing on a photo that never failed. */
  const onLoad = () => {
    if (current.failures > 0) setState({ ...current, failures: 0 });
  };

  /** Asks now, with a full set of quiet retries again: the person tapped, or the connection came back. */
  const retry = useCallback(() => {
    cancel();
    setState(s => ({ uri, generation: (s.uri === uri ? s.generation : 0) + 1, failures: 0, failed: false }));
  }, [uri, cancel]);

  // A photo that gave up does not wait to be tapped if the phone says it is back online.
  const gaveUp = current.failed;
  useEffect(() => {
    if (!gaveUp) return;
    return onlineManager.subscribe(online => { if (online) retry(); });
  }, [gaveUp, retry]);

  return { generation: current.generation, failed: current.failed, onError, onLoad, retry };
}
