// Pure helpers for Expo push: which tokens to send to, and what the tickets say.
//
// No Deno or URL imports, so vitest runs the tests beside it and every edge
// function that pushes can share one reading of Expo's answer. Expo replies
// HTTP 200 with one ticket per message, in order, and each ticket carries its
// own status. Treating the HTTP status as the outcome is how a dead FCM
// credential once looked like success for weeks (see push-fanout).

/** Expo tokens look like ExponentPushToken[...] or ExpoPushToken[...]. */
export const EXPO_TOKEN = /^Expo(nent)?PushToken\[.+\]$/;

/** Expo's documented maximum messages per send request. */
export const EXPO_MAX_PER_REQUEST = 100;

export interface ExpoTicket {
  status?: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

/**
 * Every device a user can be reached on. `push_tokens` is the real store, one
 * row per device; installs older than it still write only the legacy
 * `profiles.push_token`, so that is included until those installs are gone.
 *
 * `skipIos` drops iOS devices: Expo has no APNs credentials for the app, so
 * every send to one comes back InvalidCredentials, and each daily broadcast
 * then filed a "reached 20 of 21 devices" report that paged the owner every
 * three hours. It is not a general InvalidCredentials filter on purpose: that
 * error from an Android token is a dead FCM credential, which once looked like
 * success for weeks and must stay loud. A legacy token is dropped too when it
 * is the same device as a skipped one.
 */
export function deviceTokens(
  rows: { token: string | null; platform?: string | null }[],
  legacy: string | null | undefined,
  opts: { skipIos?: boolean; legacyOwnedByOther?: boolean } = {},
): string[] {
  const skipped = new Set(
    opts.skipIos ? rows.filter((r) => r.platform === 'ios').map((r) => r.token) : [],
  );
  const kept = rows.filter((r) => !skipped.has(r.token)).map((r) => r.token);
  // The legacy profiles.push_token is one token per account and was never
  // cleared on sign-out, so it can still name a device that someone else has
  // since signed in on. push_tokens has one row per token and follows the
  // device, so when it says another account owns this token the legacy copy is
  // stale: sending to it delivered one person's notifications to another's phone.
  const legacyUsable = legacy && !skipped.has(legacy) && !opts.legacyOwnedByOther ? legacy : null;
  const all = [...kept, legacyUsable];
  return [...new Set(all.filter((t): t is string => typeof t === 'string' && EXPO_TOKEN.test(t)))];
}

/**
 * The iOS bundle id the app ships under (app.json ios.bundleIdentifier; a test
 * keeps the two equal). Expo's APNs credentials belong to this id.
 */
export const CURRENT_IOS_BUNDLE_ID = 'com.downloadecho.echo';

const NO_APNS_CREDENTIALS = /Could not find APNs credentials for ([A-Za-z0-9._-]+)/;

/**
 * True for the one InvalidCredentials ticket that is not an outage: Expo holds
 * no APNs credentials for a bundle id the app no longer ships under.
 *
 * The app moved from com.ak2556.echo to com.downloadecho.echo on 2026-08-23. A
 * phone still running a build from before that keeps its old token, and every
 * push to it comes back "Could not find APNs credentials for com.ak2556.echo".
 * Nothing can fix that from here, and the account's other devices are fine, so
 * each notification filed a "partial delivery" letter and each daily question a
 * "reached 24 of 25 devices" one: 92 letters in a week, and an alert every three
 * hours, for installs that cannot be reached at all. The token is dead in every
 * way that matters; a phone that updates registers a new one.
 *
 * Deliberately narrow, because a credential error is also how a real outage
 * looks. The same message for the *current* bundle id (a revoked or expired
 * key), a message that does not name a bundle, and every Android
 * InvalidCredentials (a dead FCM key) stay fatal and loud.
 */
export function isRetiredBundleCredentialError(t: ExpoTicket): boolean {
  if (t.details?.error !== 'InvalidCredentials') return false;
  const bundle = NO_APNS_CREDENTIALS.exec(t.message ?? '')?.[1];
  return !!bundle && bundle !== CURRENT_IOS_BUNDLE_ID;
}

export interface TicketOutcome {
  /** Accepted by Expo for delivery. Receipts come later, keyed by ticket id. */
  accepted: { token: string; ticketId: string }[];
  /** Uninstalled, rotated or from a retired build: remove these tokens, a retry cannot help. */
  dead: string[];
  /** Anything else: a credential, payload or sender problem worth alerting on. */
  fatal: { token: string; error: string }[];
}

/** Tickets arrive in the order the messages were sent. */
export function classifyTickets(tokens: string[], tickets: ExpoTicket[]): TicketOutcome {
  const out: TicketOutcome = { accepted: [], dead: [], fatal: [] };
  tokens.forEach((token, i) => {
    const t = tickets[i];
    if (!t) {
      out.fatal.push({ token, error: 'no ticket' });
    } else if (t.status === 'ok') {
      if (t.id) out.accepted.push({ token, ticketId: t.id });
    } else if (t.details?.error === 'DeviceNotRegistered' || isRetiredBundleCredentialError(t)) {
      out.dead.push(token);
    } else {
      out.fatal.push({ token, error: `${t.details?.error ?? 'unknown'}: ${t.message ?? ''}`.trim() });
    }
  });
  return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
