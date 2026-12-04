import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { echoMediaPath } from './echoMediaKey';
import { uploadPathAllowed } from '../../cloudflare/mediaPolicy';
import { splitMediaForModeration } from '../../supabase/functions/embed-echo/mediaKinds';

const UID = '3f2b8c1e-5d4a-4e7b-9a10-0c6d2e8f1a23';

describe('echoMediaPath', () => {
  it('stays under the owner\'s folder, which the worker requires', () => {
    const path = echoMediaPath(UID, 0, 'jpg');
    expect(path.startsWith(`${UID}/`)).toBe(true);
    expect(path.split('/')).toHaveLength(2);
  });

  it('carries 128 bits that cannot be derived from the time or the owner', () => {
    const a = echoMediaPath(UID, 0, 'jpg', 1_786_000_000_000);
    const b = echoMediaPath(UID, 0, 'jpg', 1_786_000_000_000);
    // Same id, same millisecond, same slot: still different names.
    expect(a).not.toBe(b);
    expect(a).toMatch(new RegExp(`^${UID}/1786000000000_[0-9a-f]{32}_0\\.jpg$`));
  });

  it('is still accepted by the worker and still classified by extension', () => {
    const photo = echoMediaPath(UID, 2, 'webp');
    const video = echoMediaPath(UID, 'video', 'mp4');
    expect(uploadPathAllowed(photo)).toBe(true);
    expect(uploadPathAllowed(video)).toBe(true);
    const url = (p: string) => `https://echo-mobile.example.workers.dev/media/echo-media/${p}`;
    const { images, videos } = splitMediaForModeration([url(photo), url(video)]);
    expect(images).toEqual([url(photo)]);
    expect(videos).toEqual([url(video)]);
  });

  it('is what the post uploads use, never a name built from the clock alone', () => {
    const src = readFileSync(join(resolve(__dirname, '../..'), 'lib/supabaseEchoApi.ts'), 'utf8');
    expect(src).toContain("echoMediaPath(uid, i, ext)");
    expect(src).toContain("echoMediaPath(uid, 'video', ext)");
    expect(src).not.toMatch(/uploadUrlEndpoint\('echo-media', `\$\{uid\}\/\$\{Date\.now\(\)\}/);
    expect(src).not.toMatch(/const path = `\$\{uid\}\/\$\{Date\.now\(\)\}_(\$\{i\}|video)\./);
  });
});
