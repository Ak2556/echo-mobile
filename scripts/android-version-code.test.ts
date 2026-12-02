import { describe, expect, it } from 'vitest';
import { setVersionCode } from './android-version-code.mjs';

const gradle = `android {
    defaultConfig {
        applicationId 'com.downloadecho.echo'
        versionCode 19
        versionName "1.0.0"
    }
}
`;

describe('android-version-code', () => {
  it('replaces the one versionCode and reports the old value', () => {
    const r = setVersionCode(gradle, 21);
    expect(r.from).toBe(19);
    expect(r.source).toContain('        versionCode 21\n');
    expect(r.source).not.toContain('versionCode 19');
    // Nothing else moves.
    expect(r.source.replace('versionCode 21', 'versionCode 19')).toBe(gradle);
  });

  it('is not confused by a number that starts with the capture group digits', () => {
    expect(setVersionCode(gradle, 121).source).toContain('versionCode 121\n');
  });

  it.each([0, -3, 1.5, Number.NaN, 2_100_000_001])('rejects %s', n => {
    expect(() => setVersionCode(gradle, n)).toThrow(/versionCode must be/);
  });

  it('refuses to guess when there is no versionCode or more than one', () => {
    expect(() => setVersionCode('android {}', 5)).toThrow(/found 0/);
    expect(() => setVersionCode(`${gradle}\n${gradle}`, 5)).toThrow(/found 2/);
  });
});
