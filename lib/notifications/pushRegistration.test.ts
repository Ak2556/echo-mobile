import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PUSH_FOREGROUND_MIN_GAP_MS,
  PUSH_MIN_GAP_MS,
  PUSH_RATE_LIMIT_BACKOFF_MS,
  PUSH_REFRESH_AFTER_OK_MS,
  PUSH_RETRY_DELAYS_MS,
  initialRegState,
  isNetworkError,
  isRetryable,
  nextRetryDelay,
  pushResult,
  recordAttempt,
  sanitizeForReport,
  shouldAttemptRegistration,
  toggleOutcome,
  type PushRegState,
  type PushRegisterReason,
} from './pushRegistration';

const NOW = Date.UTC(2026, 11, 2, 10, 0, 0);
const MIN = 60000;
const HOUR = 60 * MIN;

const REASONS: PushRegisterReason[] = ['ok', 'web', 'denied', 'permission_error', 'no_project', 'token_failed', 'no_session', 'save_failed'];

describe('pushResult', () => {
  it.each(REASONS)('says what %s means for the permission and for registration', (reason) => {
    const r = pushResult(reason, { token: 'T' });
    expect(r.reason).toBe(reason);
    expect(r.registered).toBe(reason === 'ok');
    // Only these three say the permission is not on; a failure after it is not a refusal of it.
    expect(r.granted).toBe(!['web', 'denied', 'permission_error'].includes(reason));
  });

  it('carries the token and the database code when there are some', () => {
    expect(pushResult('save_failed', { token: 'T', code: '42501' })).toEqual({
      token: 'T', granted: true, registered: false, reason: 'save_failed', code: '42501',
    });
    expect(pushResult('denied')).toEqual({ token: null, granted: false, registered: false, reason: 'denied' });
  });
});

describe('isRetryable', () => {
  it('is true for what another attempt could fix', () => {
    expect(isRetryable(pushResult('token_failed'))).toBe(true);
    expect(isRetryable(pushResult('permission_error'))).toBe(true);
    expect(isRetryable(pushResult('save_failed'))).toBe(true);
    expect(isRetryable(pushResult('save_failed', { code: '57014' }))).toBe(true);
  });

  it('is false for what it could not', () => {
    for (const reason of ['ok', 'web', 'denied', 'no_project', 'no_session'] as const) {
      expect(isRetryable(pushResult(reason)), reason).toBe(false);
    }
    // The policy refused the row, or the hourly limit on token writes was hit.
    expect(isRetryable(pushResult('save_failed', { code: '42501' }))).toBe(false);
    expect(isRetryable(pushResult('save_failed', { code: 'P0001' }))).toBe(false);
  });
});

describe('recordAttempt', () => {
  const fresh = initialRegState('u1');

  it('remembers a success and forgets earlier failures', () => {
    const failed = recordAttempt(fresh, 'u1', pushResult('token_failed'), NOW);
    const ok = recordAttempt(failed, 'u1', pushResult('ok', { token: 'T' }), NOW + MIN);
    expect(ok).toEqual({ userId: 'u1', lastAttemptAt: NOW + MIN, lastOkAt: NOW + MIN, notBefore: 0, failures: 0 });
  });

  it('counts failures a later attempt could fix, and only those', () => {
    let s = recordAttempt(fresh, 'u1', pushResult('token_failed'), NOW);
    s = recordAttempt(s, 'u1', pushResult('save_failed', { code: '57014' }), NOW + MIN);
    expect(s.failures).toBe(2);
    s = recordAttempt(s, 'u1', pushResult('denied'), NOW + 2 * MIN);
    expect(s.failures).toBe(0);
  });

  it('holds off for an hour after the limit on token writes', () => {
    const s = recordAttempt(fresh, 'u1', pushResult('save_failed', { code: 'P0001' }), NOW);
    expect(s.notBefore).toBe(NOW + PUSH_RATE_LIMIT_BACKOFF_MS);
    expect(s.failures).toBe(0);
  });

  it('starts afresh for a different account', () => {
    const a = recordAttempt(fresh, 'u1', pushResult('save_failed', { code: 'P0001' }), NOW);
    const b = recordAttempt(a, 'u2', pushResult('token_failed'), NOW + MIN);
    expect(b).toEqual({ userId: 'u2', lastAttemptAt: NOW + MIN, lastOkAt: 0, notBefore: 0, failures: 1 });
  });
});

describe('nextRetryDelay', () => {
  it('climbs 30 s, 2 min, 10 min and then stops', () => {
    expect(PUSH_RETRY_DELAYS_MS).toEqual([30000, 120000, 600000]);
    const r = pushResult('token_failed');
    expect([1, 2, 3].map((n) => nextRetryDelay(r, n))).toEqual([30000, 120000, 600000]);
    expect(nextRetryDelay(r, 4)).toBeNull();
    expect(nextRetryDelay(r, 0)).toBeNull();
  });

  it('is not a timer for what a timer cannot fix', () => {
    for (const reason of ['ok', 'denied', 'no_project', 'no_session', 'web'] as const) {
      expect(nextRetryDelay(pushResult(reason), 1), reason).toBeNull();
    }
    expect(nextRetryDelay(pushResult('save_failed', { code: '42501' }), 1)).toBeNull();
    expect(nextRetryDelay(pushResult('save_failed', { code: 'P0001' }), 1)).toBeNull();
  });
});

describe('shouldAttemptRegistration', () => {
  const ask = (state: PushRegState, over: Partial<Parameters<typeof shouldAttemptRegistration>[0]> = {}) =>
    shouldAttemptRegistration({ state, userId: 'u1', trigger: 'launch', now: NOW, ...over });
  const attempted = (agoMs: number, over: Partial<PushRegState> = {}): PushRegState => ({
    userId: 'u1', lastAttemptAt: NOW - agoMs, lastOkAt: 0, notBefore: 0, failures: 0, ...over,
  });

  it('registers at launch on a device that has never tried', () => {
    expect(ask(initialRegState(null))).toBe(true);
    expect(ask(initialRegState('u1'))).toBe(true);
  });

  it('does not let a burst of effects register the same device several times', () => {
    expect(ask(attempted(PUSH_MIN_GAP_MS - 1))).toBe(false);
    expect(ask(attempted(PUSH_MIN_GAP_MS))).toBe(true);
    expect(ask(attempted(5000), { trigger: 'foreground' })).toBe(false);
  });

  it('lets a timer that has already waited go ahead', () => {
    expect(ask(attempted(1000), { trigger: 'retry' })).toBe(true);
  });

  it('waits out a hold-off, whatever asked', () => {
    const held = attempted(2 * HOUR, { notBefore: NOW + 1000 });
    for (const trigger of ['launch', 'foreground', 'retry'] as const) expect(ask(held, { trigger }), trigger).toBe(false);
    expect(ask({ ...held, notBefore: NOW }, { trigger: 'retry' })).toBe(true);
  });

  describe('coming back to the app', () => {
    const back = { trigger: 'foreground' } as const;

    it('picks up a registration that never worked, but not more than every ten minutes', () => {
      expect(ask(initialRegState('u1'), back)).toBe(true);
      expect(ask(attempted(PUSH_FOREGROUND_MIN_GAP_MS - 1, { failures: 2 }), back)).toBe(false);
      expect(ask(attempted(PUSH_FOREGROUND_MIN_GAP_MS, { failures: 2 }), back)).toBe(true);
    });

    it('leaves a registration that worked alone for twelve hours', () => {
      const ok = (agoMs: number) => attempted(agoMs, { lastOkAt: NOW - agoMs });
      expect(ask(ok(HOUR), back)).toBe(false);
      expect(ask(ok(PUSH_REFRESH_AFTER_OK_MS - 1), back)).toBe(false);
      expect(ask(ok(PUSH_REFRESH_AFTER_OK_MS), back)).toBe(true);
    });

    it('goes again if it worked once and failed since', () => {
      const s = attempted(20 * MIN, { lastOkAt: NOW - 2 * HOUR, failures: 1 });
      expect(ask(s, back)).toBe(true);
    });

    it('stays out of the way of someone who turned notifications off in the app', () => {
      expect(ask(initialRegState('u1'), { ...back, notificationsEnabled: false })).toBe(false);
      expect(ask(initialRegState('u1'), { ...back, notificationsEnabled: true })).toBe(true);
      expect(ask(initialRegState('u1'), back)).toBe(true);
    });

    it('treats a different account as one that has never tried', () => {
      const other = attempted(1000, { userId: 'u2', lastOkAt: NOW - 1000 });
      expect(ask(other, back)).toBe(true);
      expect(ask(other)).toBe(true);
    });
  });
});

describe('toggleOutcome', () => {
  const outcome = (reason: PushRegisterReason, code?: string) => toggleOutcome(pushResult(reason, { code }));

  it('says enabled when it is', () => {
    expect(outcome('ok')).toEqual({ enabled: true, message: 'Push notifications enabled', action: 'Done' });
    expect(outcome('no_session').enabled).toBe(true);
  });

  it('says denied only when the permission is what is off', () => {
    for (const reason of ['denied', 'web'] as const) {
      expect(outcome(reason)).toEqual({ enabled: false, message: 'Notifications permission denied', action: '' });
    }
    expect(outcome('permission_error').message).toMatch(/could not check/i);
    expect(outcome('permission_error').enabled).toBe(false);
  });

  it('keeps the switch on and says so when the permission is on but the device is not registered', () => {
    for (const r of [outcome('token_failed'), outcome('save_failed', '57014')]) {
      expect(r.enabled).toBe(true);
      expect(r.message).not.toMatch(/denied/i);
      expect(r.message).toMatch(/keep trying/i);
    }
  });

  it('promises no retry where none is coming', () => {
    for (const r of [outcome('no_project'), outcome('save_failed', '42501'), outcome('save_failed', 'P0001')]) {
      expect(r.enabled).toBe(true);
      expect(r.message).toMatch(/could not be registered/i);
      expect(r.message).not.toMatch(/keep trying|denied/i);
    }
  });
});

describe('isNetworkError', () => {
  it('recognises a lost connection by what the platforms say', () => {
    for (const message of [
      'Network request failed',
      'TypeError: Failed to fetch',
      'The request timed out.',
      'Fetching the token failed: SERVICE_NOT_AVAILABLE',
      'getaddrinfo ENOTFOUND exp.host',
      'Unable to resolve host "exp.host"',
    ]) {
      expect(isNetworkError(new Error(message)), message).toBe(true);
    }
  });

  it('does not take a real failure for one', () => {
    expect(isNetworkError(new Error('Invalid projectId'))).toBe(false);
    expect(isNetworkError({ message: 'permission denied for table push_tokens' })).toBe(false);
    expect(isNetworkError(undefined)).toBe(false);
  });
});

describe('sanitizeForReport', () => {
  it('removes the push token, an account id and anything shaped like a device token', () => {
    const fcm = 'dQw4w9WgXcQ:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqx_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';
    const text = sanitizeForReport(
      `failed for ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx] user 123e4567-e89b-12d3-a456-426614174000 fcm ${fcm}`,
    );
    expect(text).not.toContain('xxxxxxxx');
    expect(text).not.toContain('123e4567');
    expect(text).not.toContain('APA91b');
    expect(text).toContain('ExponentPushToken[redacted]');
    expect(text).toContain('[id]');
  });

  it('leaves an ordinary message readable, and short', () => {
    expect(sanitizeForReport('Invalid projectId')).toBe('Invalid projectId');
    expect(sanitizeForReport('x '.repeat(400))).toHaveLength(200);
  });

  // The database's own words are what say why a write was refused. They are long and
  // made of the same characters as a token, so the line is drawn at the length of one.
  it('leaves what the database says readable, and takes a run as long as a device token', () => {
    expect(sanitizeForReport('rate_limit_exceeded:push_token_hour:60:900')).toBe('rate_limit_exceeded:push_token_hour:60:900');
    expect(sanitizeForReport(`k ${'a'.repeat(63)} k`)).toBe(`k ${'a'.repeat(63)} k`);
    expect(sanitizeForReport(`k ${'a'.repeat(64)} k`)).toBe('k [redacted] k');
  });
});

describe('the numbers', () => {
  it('are pinned, so changing one is a deliberate edit (the runbook quotes the ten minutes and the retry steps)', () => {
    expect(PUSH_MIN_GAP_MS).toBe(30 * 1000);
    expect(PUSH_FOREGROUND_MIN_GAP_MS).toBe(10 * MIN);
    expect(PUSH_REFRESH_AFTER_OK_MS).toBe(12 * HOUR);
    expect(PUSH_RATE_LIMIT_BACKOFF_MS).toBe(HOUR);
  });

  // The database allows 60 token writes an hour, and a write that only refreshes an
  // existing token counts too. Foreground checks every ten minutes, plus the
  // timers and launches around them, are an order of magnitude under it.
  it('stay far under the hourly limit on token writes', () => {
    const foregroundPerHour = HOUR / PUSH_FOREGROUND_MIN_GAP_MS;
    expect(foregroundPerHour + PUSH_RETRY_DELAYS_MS.length + 5).toBeLessThan(60 / 3);
  });
});

// The module decides things the app and its tests both rely on, so it has to load
// anywhere. Nothing it imports could be mocked away or fail to load.
describe('pushRegistration.ts stays pure', () => {
  const code = readFileSync(join(__dirname, 'pushRegistration.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  it('imports nothing and reads no clock', () => {
    expect(code).not.toMatch(/^\s*import\s/m);
    expect(code).not.toMatch(/Date\.now|new Date\(|setTimeout|Math\.random/);
  });
});
