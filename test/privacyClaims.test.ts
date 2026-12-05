import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PRIVACY_POLICY_MD } from '../constants/legal/privacyPolicy';

/**
 * Pins the wording of privacy claims that an audit found to be wider than what
 * the code does. Each was true of a feature and read as true of the whole app.
 * They are source-text checks: when the behaviour behind one changes, the claim
 * and this test change with it, in the same commit.
 */
const ROOT = resolve(__dirname, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const policy = PRIVACY_POLICY_MD;

describe('the AI switch', () => {
  const settings = read('app/settings.tsx');

  it('does not say that nothing leaves the device when it is off', () => {
    expect(settings).not.toMatch(/none of it leaves your device/i);
    expect(read('lib/i18n/i18nPhrasesHi.ts')).not.toMatch(/Off means none of it leaves your device/);
  });

  it('names what stays on when it is off: safety checks, recommendations, feed translation', () => {
    const row = settings.match(/label=\{ttx\("AI features"\)\} subtitle=\{ttx\("([^"]+)"\)\}/)?.[1] ?? '';
    expect(row).toMatch(/Off stops those four/);
    expect(row).toMatch(/Safety checks/);
    expect(row).toMatch(/feed translation/);
  });

  it('the policy lists the same things as not covered by the switch', () => {
    expect(policy).toMatch(/What that switch does not cover/);
    expect(policy).toMatch(/\| Feed translation \|[^\n]*Not covered by the AI switch/);
    expect(policy).toMatch(/\| Moderation \|[^\n]*pictures[^\n]*Not covered by the AI switch/);
  });

  it('every client call that sends post text to the translator is described in the policy', () => {
    // Feed translation sends the text of posts to i18n-translate, with no AI consent check.
    // translateFeedItems hands the work to lib/feed/feedTranslation.ts, which makes the call.
    const api = read('lib/supabaseEchoApi.ts');
    const start = api.indexOf('async function translateFeedItems');
    expect(start).toBeGreaterThan(-1);
    const entry = api.slice(start, start + 2500);
    const feedTranslation = read('lib/feed/feedTranslation.ts');
    expect(entry + feedTranslation).toMatch(/functions\.invoke\('i18n-translate'/);
    expect(entry + feedTranslation).not.toMatch(/AiConsent/);
    expect(policy).toMatch(/feed translation/i);
  });
});

describe('what the policy says about Google and the model', () => {
  it('claims the paid Gemini API only while the runbook records what keeps it true', () => {
    // "Paid" is true only while GEMINI_API_KEY belongs to a project with billing linked.
    // The claim and the note that guards it stand or fall together.
    expect(policy).toMatch(/Google's \*\*paid\*\* Gemini API/);
    const runbook = read('docs/runbook/monitoring.md');
    expect(runbook).toMatch(/GEMINI_API_KEY/);
    expect(runbook).toMatch(/billing/i);
  });
});

describe('what the policy says about deleting direct messages', () => {
  it('matches the foreign keys: either person leaving removes a one-to-one chat', () => {
    expect(policy).not.toMatch(/Until both participants delete their accounts/);
    expect(policy).toMatch(/deleted for both people when either of them deletes their account/);
  });
});

describe('what the policy says about end-to-end encryption', () => {
  it('states that keys come from Echo\'s server and cannot be verified yet', () => {
    expect(policy).toMatch(/does not yet let you compare keys/);
  });
});

describe('what the README says about analytics', () => {
  it('does not say crash reports are opt-in; Sentry starts without consent', () => {
    const readme = read('README.md');
    expect(readme).not.toMatch(/Crash reports and usage analytics only run if you agree/);
    expect(read('app/_layout.tsx')).toMatch(/^initMonitoring\(\);/m);
  });
});
