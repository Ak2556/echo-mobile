import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Where the app calls the registering code from. These are read, not run: a screen
// takes a navigator, a store and a dozen providers to mount, and what matters here is
// that the right calls are made with the right arguments. Each guard below would fail
// on the one-line change that undoes the behaviour it names.

const read = (...parts: string[]) => readFileSync(join(__dirname, '..', '..', ...parts), 'utf8').replace(/\r\n/g, '\n');

describe('the root layout keeps a device registered', () => {
  const layout = read('app', '_layout.tsx');
  const start = layout.indexOf('function PushTokenRefresh');
  const refresh = layout.slice(start, layout.indexOf('function MiniLinkDrain', start));

  it('exists, and is mounted', () => {
    expect(start).toBeGreaterThan(-1);
    expect(layout).toMatch(/<PushTokenRefresh\s*\/>/);
  });

  it('registers when a session is ready, and only then', () => {
    expect(refresh).toMatch(/Platform\.OS === 'web' \|\| status !== 'ready' \|\| !userId/);
    expect(refresh).toMatch(/registerPushAndStoreToken\(userId, 'launch'\)/);
  });

  it('registers again when the app comes back to the front', () => {
    expect(refresh).toMatch(/AppState\.addEventListener\('change'/);
    expect(refresh).toMatch(/next !== 'active'/);
    expect(refresh).toMatch(/registerPushAndStoreToken\(userId, 'foreground'/);
  });

  it('reads whether notifications are on at that moment, not when the effect ran', () => {
    expect(refresh).toMatch(/notificationsEnabled: useAppStore\.getState\(\)\.notificationsEnabled/);
  });

  it('stops listening, and cancels a retry that is waiting, when the session ends', () => {
    expect(refresh).toMatch(/return \(\) => \{\s*sub\.remove\(\);\s*cancelPushRetry\(\);\s*\}/);
    expect(layout).toMatch(/import \{[^}]*\bcancelPushRetry\b[^}]*\} from '..\/lib\/notifications\/push'/);
  });

  // PushTokenRefresh promises never to show a permission dialog. Only
  // registerPushAndStoreToken looks at the permission before it goes ahead.
  it('goes through the call that never prompts', () => {
    expect(refresh).not.toMatch(/\bregisterForPush\b/);
  });

  it('depends on the session, not on every render', () => {
    expect(refresh).toMatch(/\}, \[status, userId\]\);/);
  });
});

describe('the three notification switches', () => {
  const screens: [string, string[]][] = [
    ['Settings', ['app', 'settings.tsx']],
    ['Notification Preferences', ['app', 'notification-prefs.tsx']],
    ['the tab-bar menu', ['app', '(tabs)', '_layout.tsx']],
  ];

  it.each(screens)('%s says what registering did, and sets the switch to match', (_name, path) => {
    const src = read(...path);
    expect(src).toMatch(/toggleOutcome\(await registerForPush\(\)\)/);
    expect(src).toMatch(/etNotificationsEnabled\(outcome\.enabled\)/);
    expect(src).toMatch(/showToast\(outcome\.message, outcome\.action\)/);
    expect(src).toMatch(/import \{ toggleOutcome \} from '[./]+\/lib\/notifications\/pushRegistration'/);
  });

  it.each(screens)('%s does not read "granted" as "registered"', (_name, path) => {
    expect(read(...path)).not.toMatch(/result\.granted/);
  });

  it.each(screens)('%s still removes this device when switched off', (_name, path) => {
    expect(read(...path)).toMatch(/clearPushToken\(\)/);
  });
});

describe('the prompts that ask for the permission', () => {
  it('the pre-prompt gate takes the OS permission, not whether a token was saved', () => {
    const gate = read('components', 'onboarding', 'PushPromptGate.tsx');
    expect(gate).toMatch(/const \{ granted \} = await registerForPush\(\)/);
    expect(gate).toMatch(/setNotificationsEnabled\(granted\)/);
  });
});
