import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TT_PHRASES } from '../lib/i18n/i18nPhrases';
import { matchDestination } from '../lib/voice/destinations';

/**
 * Insights tells people how their own echoes are doing. Three things must stay true, and none of
 * them shows up by running the screen:
 *
 *   1. get_my_insights answers only about the caller. It takes no user id (a caller-supplied
 *      identity is how past RPCs leaked other people's data), runs as definer with an empty
 *      search_path, and only a signed-in person can execute it. Supabase's default privileges
 *      grant EXECUTE on every new function to anon, so the revoke is not optional.
 *   2. It returns counts, never who viewed, liked, commented, reposted or followed.
 *   3. Every string on the screen has Hindi, a launch language, and no colour or call to Supabase
 *      bypasses the theme or the API module.
 *
 * Reads the migrations and sources (no database). The live behaviour was checked in a
 * transaction that rolls back; see the pull request.
 */
const ROOT = resolve(__dirname, '..');
const MIGRATIONS = join(ROOT, 'supabase/migrations');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const files = readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();
const withInsights = files.filter(f => /get_my_insights/i.test(readFileSync(join(MIGRATIONS, f), 'utf8')));
const stripComments = (sql: string) => sql.replace(/--[^\n]*/g, '');

/** The last definition in migration order, and every grant statement for it, in order. */
function latest() {
  let def: { file: string; head: string; body: string } | undefined;
  const create = /create\s+(?:or\s+replace\s+)?function\s+public\.get_my_insights\s*\(([^)]*)\)([\s\S]*?)(\$\w*\$)([\s\S]*?)\3\s*;/gi;
  const acl: string[] = [];
  for (const file of withInsights) {
    const sql = stripComments(readFileSync(join(MIGRATIONS, file), 'utf8'));
    for (const m of sql.matchAll(create)) def = { file, head: `${m[1]} ${m[2]}`, body: m[4] };
    for (const m of sql.matchAll(/\b(?:revoke|grant)\b[^;]*public\.get_my_insights[^;]*;/gi)) acl.push(m[0].replace(/\s+/g, ' ').trim().toLowerCase());
  }
  return { def, acl };
}

describe('get_my_insights()', () => {
  const { def, acl } = latest();

  it('exists', () => {
    expect(def, 'no migration defines public.get_my_insights').toBeDefined();
  });

  it('takes a window and a time zone, never a user', () => {
    expect(def!.head).toMatch(/p_days\s+integer/i);
    expect(def!.head).toMatch(/p_tz\s+text/i);
    expect(def!.head).not.toMatch(/uuid|user|uid|author|profile/i);
  });

  it('takes the identity from the session, and refuses without one', () => {
    expect(def!.body).toMatch(/v_uid\s+uuid\s*:=\s*auth\.uid\(\)/);
    expect(def!.body).toMatch(/if\s+v_uid\s+is\s+null\s+then\s+raise\s+exception/i);
    expect(def!.body.match(/auth\.uid\(\)/g)).toHaveLength(1);
  });

  it('only reads the caller\'s own echoes and the events on them', () => {
    expect(def!.body).toMatch(/e\.author_id\s*=\s*v_uid/);
    expect(def!.body).toMatch(/f\.following_id\s*=\s*v_uid/);
  });

  it('runs as definer with an empty search_path', () => {
    expect(def!.head).toMatch(/security\s+definer/i);
    expect(def!.head).toMatch(/set\s+search_path\s*=\s*''/i);
  });

  it('returns counts, never who did it', () => {
    // The person behind an event (`actor`) is read to leave the caller out and to count distinct
    // viewers. It must not be able to reach the result: not in the final select, not in any CTE
    // that is turned into JSON row by row, and no event CTE is serialised.
    const finalSelect = def!.body.slice(def!.body.indexOf('select jsonb_build_object('));
    expect(finalSelect).not.toMatch(/\b(actor|user_id|follower_id|author_id)\b/);
    expect(finalSelect).not.toMatch(/to_jsonb\(\s*(ev|cur|u|c)\b/);
    for (const cte of ['per_echo', 'viewed', 'engaged', 'life']) {
      const start = def!.body.search(new RegExp(String.raw`\b${cte} as \(`));
      expect(start, cte).toBeGreaterThan(-1);
      const end = def!.body.indexOf('\n    ),', start);
      expect(def!.body.slice(start, end === -1 ? undefined : end), cte).not.toMatch(/\bactor\b/);
    }
    expect(def!.body).not.toMatch(/\.(username|display_name|avatar_url|push_token|email)\b/);
  });

  it('counts other people only: the caller is left out of every event', () => {
    expect(def!.body).toMatch(/where\s+u\.actor\s+is\s+distinct\s+from\s+v_uid/);
    // The lifetime figures follow the same rule.
    expect(def!.body).toMatch(/l\.user_id\s*<>\s*v_uid/);
    expect(def!.body).toMatch(/c\.author_id\s*<>\s*v_uid/);
    expect(def!.body).toMatch(/r\.user_id\s*<>\s*v_uid/);
    expect(def!.body).toMatch(/q\.author_id\s*<>\s*v_uid/);
  });

  it('counts viewers as distinct people', () => {
    expect(def!.body).toMatch(/count\(distinct\s+actor\)\s+filter\s*\(where\s+kind\s*=\s*'view'\)\s+as\s+viewers/);
    expect(def!.body).toMatch(/count\(distinct\s+c\.actor\)\s+filter\s*\(where\s+c\.kind\s*=\s*'view'\)\s+as\s+viewers/);
  });

  it('does not build on the stored counters, which are not counts anyone can reproduce', () => {
    // view_count is raised to at least the like count on older echoes and includes the author's own
    // opens (see the migration). The others are consistent, but one rule is easier to hold: count
    // the events.
    expect(def!.body).not.toMatch(/\b(view_count|likes_count|comment_count|repost_count|follower_count)\b/);
  });

  it('caps the window at the 90 days echo_views is kept', () => {
    expect(def!.body).toMatch(/least\(\s*greatest\(\s*coalesce\(p_days,\s*30\),\s*1\),\s*90\)/);
  });

  it('is executable by signed-in users only', () => {
    expect(acl, 'the migration must revoke the default grants and grant authenticated').not.toEqual([]);
    const revoke = acl.find(s => s.startsWith('revoke'));
    expect(revoke).toMatch(/from\s+public,\s*anon\s*;?$/);
    const grants = acl.filter(s => s.startsWith('grant'));
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatch(/grant\s+execute\s+on\s+function\s+public\.get_my_insights\(integer,\s*text\)\s+to\s+authenticated\s*;?$/);
    expect(acl.join(' ')).not.toMatch(/\bto\s+(public|anon)\b/);
  });

  it('is the only migration that touches it, so nothing later re-opens the grants', () => {
    expect(withInsights).toEqual([def!.file]);
  });
});

describe('the client side of Insights', () => {
  const api = read('lib/supabaseEchoApi.ts');
  const screen = read('app/insights.tsx');
  const comps = ['StatTile', 'TrendChart', 'TopEchoRow'].map(n => ({ n, src: read(`components/insights/${n}.tsx`) }));
  const hook = read('hooks/useMyInsights.ts');

  it('calls the RPC with a window and a time zone only', () => {
    const call = /supabase\.rpc\('get_my_insights',\s*\{([^}]*)\}\)/.exec(api);
    expect(call, 'fetchMyInsights must call get_my_insights').not.toBeNull();
    expect(call![1].replace(/\s+/g, '')).toBe('p_days:days,p_tz:timeZone');
  });

  it('never reaches Supabase from a screen, component or hook', () => {
    for (const src of [screen, hook, ...comps.map(c => c.src)]) {
      expect(src).not.toMatch(/from\s+['"][./]*\/(?:lib\/)?supabase['"]/);
      expect(src).not.toMatch(/\bsupabase\./);
    }
    expect(hook).toMatch(/fetchMyInsights/);
  });

  it('keeps every colour in the theme', () => {
    for (const { n, src } of [{ n: 'app/insights', src: screen }, ...comps]) {
      expect(src.match(/(['"`])#[0-9a-fA-F]{3,8}\1/g) ?? [], n).toEqual([]);
    }
  });

  it('only animates through the theme, so reduce-motion turns it off', () => {
    expect(screen).toMatch(/animation\(FadeInUp/);
    expect(screen.match(/entering=\{(?!enter\()/g) ?? []).toEqual([]);
  });

  it('follows the reading direction of the interface', () => {
    expect(screen).toMatch(/isRTL/);
    for (const { n, src } of comps) expect(src, n).toMatch(/isRTL/);
  });

  it('labels the chart as one image with a text alternative', () => {
    const chart = comps.find(c => c.n === 'TrendChart')!.src;
    expect(chart).toMatch(/accessibilityRole="image"/);
    expect(chart).toMatch(/accessibilityLabel=\{summary\}/);
  });
});

describe('Insights in Hindi', () => {
  const hi = (TT_PHRASES as Record<string, Record<string, string> | undefined>).hi ?? {};
  const sources = ['app/insights.tsx', 'components/insights/StatTile.tsx', 'components/insights/TrendChart.tsx', 'components/insights/TopEchoRow.tsx'];

  const literals = new Set<string>();
  for (const file of sources) {
    for (const m of read(file).matchAll(/ttx\((["'])((?:(?!\1).)*)\1\)/g)) literals.add(m[2]);
  }

  it('finds the strings', () => {
    expect(literals.size).toBeGreaterThan(40);
  });

  it('has a Hindi line for every ttx() string', () => {
    expect([...literals].filter(s => !hi[s])).toEqual([]);
  });

  it('never builds a string for ttx() at run time, which no table can cover', () => {
    for (const file of sources) {
      expect(read(file).match(/ttx\((`|[^'"\s)])/g) ?? [], file).toEqual([]);
    }
  });

  it('writes no English literal where a person reads or hears it', () => {
    for (const file of sources) {
      const src = read(file);
      expect(src.match(/accessibilityLabel=(["'])[A-Za-z]/g) ?? [], file).toEqual([]);
      expect(src.match(/accessibilityHint=(["'])[A-Za-z]/g) ?? [], file).toEqual([]);
      expect(src.match(/>\s*[A-Z][a-z]+(?: [a-z]+)*\s*</g) ?? [], file).toEqual([]);
    }
  });
});

describe('Insights by voice', () => {
  it('opens on the phrases people say', () => {
    for (const phrase of ['insights', 'my insights', 'open echo insights', 'show my stats', 'मेरे इनसाइट्स दिखाओ']) {
      expect(matchDestination(phrase), phrase).toBe('/insights');
    }
  });

  it('does not take an ordinary sentence that mentions insights away from where it was going', () => {
    for (const phrase of ['give me insights on this topic', 'what insights can you draw from this']) {
      expect(matchDestination(phrase), phrase).not.toBe('/insights');
    }
  });
});
