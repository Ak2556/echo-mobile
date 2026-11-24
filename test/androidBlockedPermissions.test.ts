import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 2026-11-24: the first Play submission. Play asks for a description and a video of
// every foreground-service type the app declares, and Data safety has to match the
// permissions. EchoX never plays audio in the background on Android and never reads
// contacts; these arrive through dependencies (expo-audio, and another library), so
// they are blocked here. expo-audio starts its media service only after
// setActiveForLockScreen(true), which the app never calls.
const blocked: string[] = JSON.parse(readFileSync('app.json', 'utf8')).expo.android.blockedPermissions;

describe('Android permissions the app does not use stay blocked', () => {
  it.each([
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.READ_CONTACTS',
    'android.permission.WRITE_CONTACTS',
  ])('%s', p => {
    expect(blocked).toContain(p);
  });

  it('no app code turns on lock-screen playback, which would need the media service', () => {
    const { execSync } = require('node:child_process') as typeof import('node:child_process');
    const hits = execSync("grep -rl 'setActiveForLockScreen' app components lib hooks || true", { encoding: 'utf8' }).trim();
    expect(hits).toBe('');
  });
});
