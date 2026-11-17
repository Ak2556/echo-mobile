import { classifyError } from '../../components/common/ErrorState';
import { isRecipientNotReady } from '../e2ee/crypto';

/**
 * Classifies write errors and turns raw Supabase/PostgREST/network failures
 * into short, human messages. Shared by the global mutation handler, the write
 * layer, and the offline outbox.
 */

type MaybeErr = { message?: string; code?: string; status?: number; details?: string } | null | undefined;

/**
 * Is this error worth retrying automatically? Network / timeout / 5xx are
 * transient; 4xx, RLS (42501) and integrity-constraint (23xxx) violations are
 * permanent and must NOT be hammered.
 */
export function isTransientError(err: unknown): boolean {
  const kind = classifyError(err); // 'offline' | 'timeout' | 'server' | 'unknown'
  if (kind === 'offline' || kind === 'timeout' || kind === 'server') return true;

  const e = err as MaybeErr;
  const status = typeof e?.status === 'number' ? e.status : undefined;
  if (status !== undefined) {
    if (status >= 500) return true;
    if (status >= 400) return false; // client error → permanent
  }

  const code = (e?.code ?? '').toString();
  if (/^23/.test(code)) return false;   // integrity constraint violation
  if (code === '42501') return false;   // RLS: insufficient privilege

  // React Native fetch failures usually carry no status.
  const msg = (e?.message ?? '').toLowerCase();
  if (msg.includes('network request failed') || msg.includes('failed to fetch') || msg.includes('timed out')) {
    return true;
  }
  return false; // default: treat unknown as permanent (don't retry blindly)
}

/**
 * Invalid / expired session — the refresh token is gone or revoked, so the user
 * must sign in again. Callers should recover by signing out (→ login) rather
 * than surfacing the raw Supabase AuthApiError.
 */
export function isAuthSessionError(err: unknown): boolean {
  const e = err as MaybeErr & { name?: string };
  const msg = (e?.message ?? '').toLowerCase();
  const code = (e?.code ?? '').toString().toLowerCase();
  if (code === 'refresh_token_not_found' || code === 'session_not_found') return true;
  if (msg.includes('refresh token') || msg.includes('invalid refresh')) return true;
  if (msg.includes('session') && (msg.includes('expired') || msg.includes('not found'))) return true;
  if (e?.name === 'AuthApiError' && (msg.includes('token') || msg.includes('session'))) return true;
  return false;
}

/** True for a duplicate/unique-conflict — safe to treat an insert as success. */
export function isDuplicateError(err: unknown): boolean {
  const e = err as MaybeErr;
  const code = (e?.code ?? '').toString();
  if (code === '23505') return true; // unique_violation
  const msg = (e?.message ?? '').toLowerCase();
  return msg.includes('duplicate') || msg.includes('already exists');
}

/**
 * The client has no session at all (supabase-js returned none), as opposed to a
 * refresh that the server rejected. Writes throw this before sending anything,
 * so it must not read as a connection problem.
 */
export function isNotSignedInError(err: unknown): boolean {
  return (err as MaybeErr | null)?.message === 'Not signed in';
}

/** A short, honest message to show when a write fails. */
export const RECIPIENT_NOT_READY_MESSAGE =
  'They need to update EchoX before you can message them. Text in one-to-one chats is end-to-end encrypted, so it can only go to someone on a current version.';

export function friendlyWriteError(err: unknown): string {
  if (isRecipientNotReady(err)) return RECIPIENT_NOT_READY_MESSAGE;
  if (isAuthSessionError(err)) return 'Your session expired — please sign in again.';
  if (isNotSignedInError(err)) return 'Your session ended — sign out and back in to do that.';
  const kind = classifyError(err);
  if (kind === 'offline') return 'You’re offline — we’ll sync this when you’re back.';
  if (kind === 'timeout') return 'That took too long. Please try again.';
  if (kind === 'server') return 'EchoX is having a moment. Please try again.';

  const e = err as MaybeErr;
  if (e?.status === 401 || e?.status === 403 || e?.code === '42501') return 'You don’t have permission to do that.';
  if (e?.status === 409 || isDuplicateError(err)) return 'That was already saved.';
  return 'Couldn’t save. Please try again.';
}
