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

describe('privacy policy discloses the mood tone', () => {
  const policy = src('constants/legal/privacyPolicy.ts');

  it('is version 3.4 so everyone is asked to agree again to the new processing', () => {
    expect(policy).toMatch(/PRIVACY_VERSION = '3\.4'/);
    expect(policy).toMatch(/PRIVACY_UPDATED = 'November 30, 2026'/);
  });

  it('says what is sent, for how long, and where to turn it off', () => {
    expect(policy).toMatch(/\*\*Mood tone\*\*[^\n]*stays on your phone[^\n]*gentle, playful or hype[^\n]*36 hours[^\n]*Settings → Privacy → Mood-based notification tone/);
  });

  it('lists the lawful basis and the retention period', () => {
    expect(policy).toMatch(/\| Mood-based notification tone \|[^\n]*Consent/);
    expect(policy).toMatch(/\| Mood tone \(if shared\) \| 36 hours/);
  });
});

describe('mood data does not follow the phone to the next account', () => {
  it('is wiped with the rest of the local user data, and the live switch is reset', () => {
    expect(src('lib/core/localDataReset.ts')).toMatch(/clearMoodData\(\)/);
    expect(src('lib/auth/listener.ts')).toMatch(/app\.setMoodToneSharing\(false\)/);
  });
});
