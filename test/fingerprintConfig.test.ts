import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

/**
 * The OTA runtime is a fingerprint of the project. Anything in it that changes without changing
 * native code strands every installed build from updates. These three were each measured doing
 * exactly that (.gitignore and package.json scripts on 2026-10-03/04, versionCode on 2026-11-18).
 */
const config = createRequire(import.meta.url)(join(resolve(__dirname, '..'), 'fingerprint.config.js')) as {
  sourceSkips: string[];
};

describe('fingerprint.config.js', () => {
  it.each(['GitIgnore', 'PackageJsonScriptsAll', 'ExpoConfigVersions'])('skips %s', skip => {
    expect(config.sourceSkips).toContain(skip);
  });
});
