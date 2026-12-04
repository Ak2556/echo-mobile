import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Analytics are opt-in, and the consent banner and the privacy policy both say the
 * choice can be changed later in Settings. Withdrawing must actually stop capture,
 * be remembered by the SDK, and not stop a later "yes" from working.
 */
function fakePostHog() {
  const instances: Array<ReturnType<typeof makeClient>> = [];
  function makeClient() {
    return {
      capture: vi.fn(),
      identify: vi.fn(),
      reset: vi.fn(),
      optOut: vi.fn(async () => undefined),
      optIn: vi.fn(async () => undefined),
    };
  }
  class PostHog {
    constructor() {
      const c = makeClient();
      instances.push(c);
      return c as unknown as PostHog;
    }
  }
  return { module: { default: PostHog as never }, instances };
}

async function load() {
  vi.resetModules();
  return import('./analytics');
}

describe('withdrawing analytics consent', () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_POSTHOG_KEY = 'phc_test_key';
  });
  afterEach(() => {
    delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
  });

  it('captures nothing until consent starts the client', async () => {
    const { track } = await load();
    const ph = fakePostHog();
    track('app_open');
    expect(ph.instances).toHaveLength(0);
  });

  it('captures after init, and stopAnalytics stops it at once', async () => {
    const { initAnalytics, stopAnalytics, track, identify } = await load();
    const ph = fakePostHog();
    initAnalytics(() => ph.module);
    track('app_open');
    expect(ph.instances[0].capture).toHaveBeenCalledTimes(1);

    stopAnalytics();
    track('echo_liked');
    identify('user-1');
    expect(ph.instances[0].capture).toHaveBeenCalledTimes(1);
    expect(ph.instances[0].identify).not.toHaveBeenCalled();
  });

  it('opts the SDK out and forgets the device, so the choice survives a restart', async () => {
    const { initAnalytics, stopAnalytics } = await load();
    const ph = fakePostHog();
    initAnalytics(() => ph.module);
    stopAnalytics();
    expect(ph.instances[0].optOut).toHaveBeenCalledTimes(1);
    expect(ph.instances[0].reset).toHaveBeenCalledTimes(1);
  });

  it('a later yes works: a fresh client, with any remembered opt-out cleared', async () => {
    const { initAnalytics, stopAnalytics, track } = await load();
    const ph = fakePostHog();
    initAnalytics(() => ph.module);
    stopAnalytics();

    initAnalytics(() => ph.module);
    expect(ph.instances).toHaveLength(2);
    expect(ph.instances[1].optIn).toHaveBeenCalledTimes(1);
    track('app_open');
    expect(ph.instances[1].capture).toHaveBeenCalledTimes(1);
    expect(ph.instances[0].capture).not.toHaveBeenCalled();
  });

  it('is a no-op when analytics never started', async () => {
    const { stopAnalytics } = await load();
    expect(() => stopAnalytics()).not.toThrow();
  });

  it('does not start without a project key', async () => {
    delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
    const { initAnalytics } = await load();
    const ph = fakePostHog();
    initAnalytics(() => ph.module);
    expect(ph.instances).toHaveLength(0);
  });
});

describe('what the consent text says about analytics is true', () => {
  const ROOT = resolve(__dirname, '../..');
  const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

  it('Settings has the switch the banner and the policy point to', () => {
    const settings = read('app/settings.tsx');
    expect(settings).toMatch(/ttx\("Usage analytics"\)/);
    expect(settings).toMatch(/stopAnalytics\(\)/);
    expect(settings).toMatch(/setAnalyticsConsentAsync\(on \? 'accepted' : 'declined'\)/);
  });

  it('the banner does not call account-linked analytics anonymous', () => {
    const banner = read('components/ConsentBanner.tsx');
    expect(banner).not.toMatch(/anonymous/i);
  });

  it('analytics are identified by the account id alone, never a username or other trait', () => {
    for (const path of ['app/auth/signup-wizard.tsx', 'lib/auth/listener.ts']) {
      const calls = [...read(path).matchAll(/\bidentify\(([^)]*)\)/g)].map(m => m[1].trim());
      expect(calls.length).toBeGreaterThan(0);
      for (const args of calls) expect(args).not.toContain(',');
    }
  });
});
