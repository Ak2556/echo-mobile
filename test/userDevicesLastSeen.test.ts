import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The device registry (public.user_devices) is readable by every signed-in user,
 * because you cannot seal a message to someone without their public key. Its
 * last_seen_at column is stamped with the exact time a signed-in device starts,
 * so while it was selectable it let any account read when anyone last opened
 * Echo, whatever they chose under Settings -> Privacy. The column must stay
 * writable by its owner (the app stamps it) and unreadable by clients.
 *
 * Reads the migrations, like securityHardening.test.ts, so it runs without a
 * database. The behaviour was exercised against the live schema inside a
 * transaction that rolls back.
 */
const ROOT = resolve(__dirname, '..');
const MIGRATIONS = join(ROOT, 'supabase/migrations');
const files = readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();
const strip = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');

/** user_devices privilege statements, in migration order. */
const statements = files.flatMap(file =>
  strip(readFileSync(join(MIGRATIONS, file), 'utf8'))
    .split(';')
    .map(s => s.trim())
    .filter(s => /\bpublic\.user_devices\b/i.test(s) && /^(grant|revoke)\b/i.test(s))
    .map(text => ({ file, text })),
);

/** Whether `authenticated` can select last_seen_at once every migration has run. */
function authenticatedCanReadLastSeen(): boolean {
  let can = false;
  for (const { text } of statements) {
    const touchesAuthenticated = /\b(to|from)\b[^;]*\bauthenticated\b/i.test(text);
    if (!touchesAuthenticated) continue;
    const grant = /^grant\b/i.test(text);
    const tableWide = /^(grant|revoke)\s+(all(\s+privileges)?|select)\s+on\b/i.test(text);
    const columns = /^(grant|revoke)\s+select\s*\(([^)]*)\)/i.exec(text)?.[2] ?? '';
    const names = columns.split(',').map(c => c.trim().toLowerCase());
    if (tableWide) can = grant;
    else if (names.includes('last_seen_at')) can = grant;
  }
  return can;
}

describe('user_devices.last_seen_at', () => {
  it('is not selectable by signed-in users once every migration has run', () => {
    expect(authenticatedCanReadLastSeen()).toBe(false);
  });

  it('can still be written by its owner, so every build keeps stamping it', () => {
    const granted = statements.some(
      s => /^grant\s+update\s*\([^)]*\blast_seen_at\b[^)]*\)\s+on\s+public\.user_devices\s+to\s+authenticated/i.test(s.text),
    );
    const revoked = statements.some(
      s => /^revoke\s+update\b[^;]*\blast_seen_at\b/i.test(s.text),
    );
    expect(granted).toBe(true);
    expect(revoked).toBe(false);
  });

  it('is never selected by the app', () => {
    const src = readFileSync(join(ROOT, 'lib/e2ee/deviceKeys.ts'), 'utf8');
    const selects = [...src.matchAll(/\.select\(\s*['"`]([^'"`]*)['"`]/g)].map(m => m[1]);
    expect(selects.length).toBeGreaterThan(0);
    for (const columns of selects) expect(columns).not.toMatch(/last_seen_at/);
  });
});
