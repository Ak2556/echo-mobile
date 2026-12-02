import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import {
  SHARED_DEBUG_SHA,
  extractDigests,
  judgeSigner,
  readZipEntry,
} from './verify-apk.mjs';

// What an EAS-key certificate looks like in apksigner output (value is made up, prefix is the real one).
const EAS_LIKE = '64635d45' + 'ab'.repeat(28);

describe('signer judgement', () => {
  it('finds 64-hex digests in both apksigner output shapes and de-duplicates them', () => {
    const newer = `Verifies\nV2 Signer: certificate SHA-256 digest: ${EAS_LIKE.toUpperCase()}\nV3 Signer: certificate SHA-256 digest: ${EAS_LIKE}`;
    const older = `Signer #1 certificate SHA-256: ${EAS_LIKE}`;
    expect(extractDigests(newer)).toEqual([EAS_LIKE]);
    expect(extractDigests(older)).toEqual([EAS_LIKE]);
    expect(extractDigests('abc ' + 'a'.repeat(63) + ' ' + 'a'.repeat(65))).toEqual([]);
  });

  it("refuses Expo's shared debug key", () => {
    const out = `Signer #1 certificate SHA-256: ${SHARED_DEBUG_SHA}`;
    expect(judgeSigner(out, extractDigests(out))).toMatch(/SHARED debug key/);
  });

  it('refuses a debug certificate by name even if the digest is unknown', () => {
    const out = `Signer #1 certificate DN: CN=Android Debug, O=Unknown\nSigner #1 certificate SHA-256: ${EAS_LIKE}`;
    expect(judgeSigner(out, extractDigests(out))).toMatch(/debug certificate/);
  });

  it('refuses a malformed archive and output with no certificate', () => {
    expect(judgeSigner('ApkFormatException: x', [])).toMatch(/not a valid APK/);
    expect(judgeSigner('DOES NOT VERIFY', [])).toMatch(/could not read any signer/);
  });

  it('accepts a release signer, and enforces --signer with colons and case ignored', () => {
    const out = `Signer #1 certificate SHA-256: ${EAS_LIKE}`;
    const d = extractDigests(out);
    expect(judgeSigner(out, d)).toBeNull();
    expect(judgeSigner(out, d, '64:63:5D:45')).toBeNull();
    expect(judgeSigner(out, d, '64:63:5d:46')).toMatch(/does not start with/);
  });

  it('uses the same debug digest as the shell script CI runs', () => {
    const sh = readFileSync(join(__dirname, 'verify-apk-signer.sh'), 'utf8');
    expect(sh).toContain(`SHARED_DEBUG_SHA=${SHARED_DEBUG_SHA}`);
  });
});

interface Entry { name: string; data: string; deflate?: boolean; localExtra?: number }

/** A minimal zip: stored or deflated entries, optional zipalign-style padding in the LOCAL extra field only. */
function buildZip(entries: Entry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const raw = Buffer.from(e.data);
    const body = e.deflate ? deflateRawSync(raw) : raw;
    const extra = Buffer.alloc(e.localExtra ?? 0, 0x7a);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(e.deflate ? 8 : 0, 8);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(extra.length, 28);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(e.deflate ? 8 : 0, 10);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    parts.push(lh, name, extra, body);
    central.push(cd, name);
    offset += 30 + name.length + extra.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

function write(entries: Entry[]): string {
  const file = join(mkdtempSync(join(tmpdir(), 'apk-')), 'a.apk');
  writeFileSync(file, buildZip(entries));
  return file;
}

describe('readZipEntry', () => {
  const hash = '317ad4358395d88489dd571ed51238a9378e0b00';

  it('reads a stored entry and a deflated one', () => {
    const file = write([
      { name: 'AndroidManifest.xml', data: 'x'.repeat(50) },
      { name: 'assets/fingerprint', data: hash, deflate: true },
    ]);
    expect(readZipEntry(file, 'assets/fingerprint')?.toString()).toBe(hash);
    expect(readZipEntry(file, 'AndroidManifest.xml')?.toString()).toBe('x'.repeat(50));
  });

  it('uses the local extra-field length, which zipalign changes and the central one does not', () => {
    const file = write([{ name: 'assets/fingerprint', data: hash, localExtra: 17 }]);
    expect(readZipEntry(file, 'assets/fingerprint')?.toString()).toBe(hash);
  });

  it('returns null for a missing entry and throws for a non-zip', () => {
    expect(readZipEntry(write([{ name: 'a', data: 'b' }]), 'assets/fingerprint')).toBeNull();
    const junk = join(mkdtempSync(join(tmpdir(), 'apk-')), 'junk');
    writeFileSync(junk, 'this is not a zip file at all, just text');
    expect(() => readZipEntry(junk, 'a')).toThrow(/not a zip/);
  });
});
