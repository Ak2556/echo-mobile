#!/usr/bin/env node
/**
 * Judge a finished Android APK before it is installed on a device, uploaded, or
 * handed to anyone. Portable twin of scripts/verify-apk-signer.sh: CI keeps
 * using the shell script on Ubuntu; this one also runs on Windows, where there
 * is no bash, no `unzip`, and the SDK ships `apksigner.bat` rather than a file
 * named `apksigner`.
 *
 *   node scripts/verify-apk.mjs <apk> [--signer <sha256 prefix>] [--runtime <hash prefix>]
 *
 * What it checks, in order:
 *   1. The signer is not Expo's shared debug key (same refusal as the shell
 *      script: anyone with a stock Expo checkout could ship an update over it).
 *   2. With --signer, the signer certificate SHA-256 starts with that prefix.
 *      Echo's release key (the EAS key) starts 64:63:5d:45; colons are ignored.
 *   3. It prints the update runtime embedded in the APK (`assets/fingerprint`).
 *      With --runtime, it must start with that prefix. An OTA only reaches a
 *      build whose embedded runtime equals what `eas update` computes, so this
 *      is the check that says whether a build will ever receive updates.
 *
 * It does not check zip alignment: run build-tools' `zipalign -c -P 16 4 <apk>`.
 *
 * The SDK is found from ANDROID_HOME / ANDROID_SDK_ROOT, then the per-OS
 * default location. apksigner is run as `java -jar lib/apksigner.jar`, which is
 * all its wrapper script does, so the same call works on every OS. Java comes
 * from JAVA_HOME, else PATH. APKSIGNER_JAR overrides the jar.
 */
import { Buffer } from 'node:buffer';
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

// SHA-256 of android/app/debug.keystore, which Expo vendors into every prebuild.
// Keep identical to SHARED_DEBUG_SHA in verify-apk-signer.sh (a test enforces it).
export const SHARED_DEBUG_SHA =
  'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c';

/** Every distinct 64-hex token in apksigner's output, lower-cased. Format-agnostic on purpose. */
export function extractDigests(output) {
  const found = String(output).match(/\b[0-9a-fA-F]{64}\b/g) ?? [];
  return [...new Set(found.map(h => h.toLowerCase()))];
}

/** Returns an error message when the signer is unacceptable, otherwise null. */
export function judgeSigner(output, digests, expectPrefix) {
  if (/ApkFormatException|not a ZIP archive/i.test(output)) return 'not a valid APK';
  if (digests.length === 0) return 'could not read any signer certificate';
  if (digests.includes(SHARED_DEBUG_SHA)) {
    return `signed with Expo's SHARED debug key (${SHARED_DEBUG_SHA}); anyone with a stock Expo checkout could ship an update over it`;
  }
  if (/CN=Android Debug/i.test(output)) return 'signed with an Android debug certificate';
  if (expectPrefix) {
    const want = expectPrefix.replace(/[:\s]/g, '').toLowerCase();
    if (!want || !digests.some(d => d.startsWith(want))) {
      return `signer ${digests.join(', ')} does not start with ${want}`;
    }
  }
  return null;
}

/** Reads one entry from a zip without loading the whole archive (an APK is ~170 MB). */
export function readZipEntry(file, entryName) {
  const fd = openSync(file, 'r');
  try {
    const size = fstatSync(fd).size;
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not a zip archive (no end-of-central-directory record)');
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOffset);

    for (let p = 0; p + 46 <= cdSize && cd.readUInt32LE(p) === 0x02014b50; ) {
      const method = cd.readUInt16LE(p + 10);
      const compSize = cd.readUInt32LE(p + 20);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      if (name === entryName) {
        const lh = Buffer.alloc(30);
        readSync(fd, lh, 0, 30, localOffset);
        if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`bad local header for ${entryName}`);
        const dataAt = localOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
        const raw = Buffer.alloc(compSize);
        readSync(fd, raw, 0, compSize, dataAt);
        if (method === 0) return raw;
        if (method === 8) return inflateRawSync(raw);
        throw new Error(`unsupported compression method ${method} for ${entryName}`);
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

function sdkRoot() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.platform === 'win32' && process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    process.platform === 'darwin' && join(homedir(), 'Library', 'Android', 'sdk'),
    process.platform === 'linux' && join(homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);
  return candidates.find(existsSync);
}

/** Highest build-tools version that has lib/apksigner.jar. */
function findApksignerJar() {
  if (process.env.APKSIGNER_JAR) return process.env.APKSIGNER_JAR;
  const root = sdkRoot();
  if (!root) return null;
  const bt = join(root, 'build-tools');
  if (!existsSync(bt)) return null;
  const numeric = v => v.split(/[.-]/).map(n => parseInt(n, 10) || 0);
  const versions = readdirSync(bt).sort((a, b) => {
    const [x, y] = [numeric(a), numeric(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    }
    return 0;
  });
  for (const v of versions.reverse()) {
    const jar = join(bt, v, 'lib', 'apksigner.jar');
    if (existsSync(jar)) return jar;
  }
  return null;
}

function parseArgs(argv) {
  const out = { apk: null, signer: null, runtime: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--signer') out.signer = argv[++i];
    else if (argv[i] === '--runtime') out.runtime = argv[++i];
    else if (!out.apk) out.apk = argv[i];
    else return null;
  }
  return out.apk ? out : null;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error('usage: node scripts/verify-apk.mjs <apk> [--signer <sha256 prefix>] [--runtime <hash prefix>]');
    return 2;
  }
  if (!existsSync(args.apk)) { console.error(`error: no APK at ${args.apk}`); return 1; }

  const jar = findApksignerJar();
  if (!jar) {
    console.error('error: apksigner.jar not found. Set ANDROID_HOME to the Android SDK (it needs build-tools).');
    return 1;
  }
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  // apksigner exits 0 even when it throws on a malformed archive, so judge the text, not the status.
  const run = spawnSync(java, ['-jar', jar, 'verify', '--print-certs', args.apk], { encoding: 'utf8' });
  if (run.error) { console.error(`error: could not run java (${run.error.message}). Set JAVA_HOME to a JDK.`); return 1; }
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  console.log(output.trim());

  const digests = extractDigests(output);
  const problem = judgeSigner(output, digests, args.signer);
  if (problem) { console.error(`\nerror: ${problem}`); return 1; }

  let embedded = null;
  try {
    embedded = readZipEntry(args.apk, 'assets/fingerprint')?.toString('utf8').trim() ?? null;
  } catch (e) {
    console.error(`error: ${e.message}`);
    return 1;
  }
  console.log(`\nSigner SHA-256: ${digests.join(', ')}`);
  console.log(`Embedded update runtime: ${embedded ?? '(none: this APK cannot receive OTA updates)'}`);
  if (args.runtime) {
    const want = args.runtime.toLowerCase();
    if (!embedded || !embedded.toLowerCase().startsWith(want)) {
      console.error(`error: embedded runtime ${embedded ?? '(none)'} does not start with ${want}. OTA updates published for ${want} will not reach this build.`);
      return 1;
    }
  }
  console.log('\nOK');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
