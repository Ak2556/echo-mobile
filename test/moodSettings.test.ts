import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(p, 'utf8');

describe('mood tone sharing switch', () => {
  const settings = src('app/settings.tsx');

  it('sits in Settings next to Personalized notifications, off unless chosen', () => {
    expect(settings).toMatch(/ttx\("Mood-based notification tone"\)/);
    expect(settings).toMatch(/SwitchEl\(s\.moodToneSharing, handleMoodToneSharing\)/);
    expect(src('store/slices/settingsSlice.ts')).toMatch(/moodToneSharing: b\('moodToneSharing', false\)/);
  });

  it('flipping it re-syncs the profile, which clears the server-side tone when off', () => {
    const handler = settings.slice(settings.indexOf('const handleMoodToneSharing'));
    const body = handler.slice(0, handler.indexOf('\n  };') + 5);
    expect(body).toMatch(/s\.setMoodToneSharing\(enabled\)/);
    expect(body).toMatch(/syncNotificationProfile\(s\.personalizedNotifications\)/);
  });
});
