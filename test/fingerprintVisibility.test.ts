import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * thinking-fingerprint summarises how a person thinks from their published
 * echoes. It used to read those echoes with the service-role client, which
 * ignores row-level security, for whatever user id the caller sent. That made a
 * private account's posts readable (as a model-written summary) by any
 * signed-in stranger, and sent them to the model. The function must read
 * someone's echoes only as the caller, so the policy that hides a private
 * account's posts from the feed hides them here, and must not profile anyone
 * `can_be_profiled` refuses.
 *
 * Edge functions are Deno code the app's tests cannot import, so, like
 * edgeFunctions.test.ts, this reads the source.
 */
const src = readFileSync(
  join(resolve(__dirname, '..'), 'supabase/functions/thinking-fingerprint/index.ts'),
  'utf8',
);
const code = src.replace(/\/\/[^\n]*/g, '');

describe('thinking-fingerprint reads echoes as the caller', () => {
  it('builds a client from the anon key and the caller\'s own token', () => {
    expect(code).toMatch(/const asCaller = createClient\(SUPABASE_URL, ANON_KEY,/);
    expect(code).toMatch(/Authorization: `Bearer \$\{token\}`/);
  });

  it('never reads public_echoes through the service-role client', () => {
    expect(code).not.toMatch(/\bsupabase\s*\.from\(\s*["']public_echoes["']\s*\)/);
    expect(code).not.toMatch(/\bsupabase\s*\n\s*\.from\(\s*["']public_echoes["']\s*\)/);
  });

  it('counts and fetches the echoes through that client', () => {
    const viaCaller = code.match(/asCaller\s*\.from\(\s*["']public_echoes["']\s*\)/g) ?? [];
    expect(viaCaller.length).toBe(2);
  });

  it('serves the cache only after the visibility count, and the count comes first', () => {
    const count = code.indexOf('const { count: echoCount } = await asCaller');
    const cache = code.indexOf('.from("thinking_fingerprints")');
    const gate = code.indexOf('if (total < MIN_ECHOES)');
    expect(count).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(count);
    expect(cache).toBeGreaterThan(gate);
  });
});

describe('thinking-fingerprint does not profile minors or unknown ages', () => {
  it('asks can_be_profiled for the target before reading anything about them', () => {
    const profilable = code.indexOf('.rpc("can_be_profiled"');
    const count = code.indexOf('const { count: echoCount }');
    expect(profilable).toBeGreaterThan(-1);
    expect(profilable).toBeLessThan(count);
  });

  it('fails closed: an error or anything but true ends the request', () => {
    expect(code).toMatch(/if \(profilableErr\) return json\(\{ error: [^)]*\}, 500\)/);
    expect(code).toMatch(/if \(profilable !== true\) return json\(\{ ready: false, echo_count: 0 \}\)/);
  });
});
