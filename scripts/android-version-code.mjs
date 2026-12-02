#!/usr/bin/env node
/**
 * Set `versionCode` in the generated android/app/build.gradle.
 *
 *   node scripts/android-version-code.mjs <number> [path/to/build.gradle]
 *
 * app.json carries the checked-in versionCode, and `expo prebuild` copies it into
 * build.gradle. A local Gradle build that has to install over an existing APK
 * (`adb install -r` refuses a lower code) or go to Play (which refuses a code it
 * has already seen) needs a different number, and app.json is not the place for
 * it: that would be a committed change to make a throwaway build. android/ is
 * generated and gitignored, so the number is set there after prebuild and is
 * gone on the next `prebuild --clean`.
 *
 * This replaces `sed -i '' 's/versionCode 19/versionCode 21/'`, whose `-i ''`
 * form is BSD (macOS) only and has no equivalent on a Windows PC.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PATTERN = /(\bversionCode\s+)(\d+)/g;

/** Returns { source, from } with the number replaced; throws unless exactly one versionCode exists. */
export function setVersionCode(source, next) {
  if (!Number.isInteger(next) || next < 1 || next > 2_100_000_000) {
    throw new Error(`versionCode must be an integer between 1 and 2100000000, got ${next}`);
  }
  const matches = [...source.matchAll(PATTERN)];
  if (matches.length !== 1) {
    throw new Error(`expected exactly one "versionCode <n>" line, found ${matches.length}`);
  }
  return { source: source.replace(PATTERN, (_all, head) => `${head}${next}`), from: Number(matches[0][2]) };
}

function main() {
  const [raw, file = 'android/app/build.gradle'] = process.argv.slice(2);
  if (!raw || !/^\d+$/.test(raw)) {
    console.error('usage: node scripts/android-version-code.mjs <number> [path/to/build.gradle]');
    return 2;
  }
  try {
    const { source, from } = setVersionCode(readFileSync(file, 'utf8'), Number(raw));
    writeFileSync(file, source);
    console.log(`${file}: versionCode ${from} -> ${raw}`);
    return 0;
  } catch (e) {
    console.error(`error: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
