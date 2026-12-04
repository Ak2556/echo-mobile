import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The privacy policy promises that deleting an account removes every file the
 * person uploaded. Files live in Cloudflare R2, which only the delete-account
 * edge function (and the 'erasure' job it queues) can reach, so the SQL RPC
 * delete_account(), callable by any signed-in user, must not be a second way to
 * delete the account rows alone: that leaves the media behind, still served to
 * anyone holding its URL.
 *
 * Reads the migrations (no database), and the live behaviour was checked in a
 * transaction that rolls back.
 */
const ROOT = resolve(__dirname, '..');
const MIGRATIONS = join(ROOT, 'supabase/migrations');
const files = readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();

/** The last `create function public.delete_account()` in migration order. */
function latestDeleteAccount(): { file: string; body: string } | undefined {
  let latest: { file: string; body: string } | undefined;
  const pattern = /create\s+(?:or\s+replace\s+)?function\s+public\.delete_account\s*\(\s*\)[\s\S]*?(\$\w*\$)([\s\S]*?)\1\s*;/gi;
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
    for (const m of sql.matchAll(pattern)) latest = { file, body: m[2].replace(/--[^\n]*/g, '') };
  }
  return latest;
}

describe('delete_account() RPC', () => {
  const def = latestDeleteAccount();

  it('exists', () => {
    expect(def).toBeDefined();
  });

  it('hands the erasure to the queue the edge function uses', () => {
    expect(def!.body).toMatch(/public\.request_erasure\(\s*v_uid\s*\)/);
  });

  it('takes the identity from the session, never from an argument', () => {
    expect(def!.body).toMatch(/v_uid\s+uuid\s*:=\s*auth\.uid\(\)/);
  });

  it('does not delete the account rows itself, which would orphan the media', () => {
    expect(def!.body).not.toMatch(/delete\s+from\s+(public\.profiles|auth\.users)/i);
  });

  it('is the edge function, not this RPC, that the app calls', () => {
    const src = readFileSync(join(ROOT, 'lib/supabaseEchoApi.ts'), 'utf8');
    expect(src).toMatch(/functions\.invoke\('delete-account'/);
    expect(src).not.toMatch(/rpc\('delete_account'/);
  });
});
