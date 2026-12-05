/**
 * An iPhone tester saw the Explore grid draw every uploaded video as a dark tile with a play button,
 * while the feed and the profile grid showed a frame of the same clips. The tile never asked for one.
 * Layout is checked on a device; these pin the rule in source.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const explore = readFileSync(resolve(__dirname, '..', 'app/(tabs)/explore.tsx'), 'utf8');
const tile = explore.slice(explore.indexOf('function ExploreVideoTile'), explore.indexOf('function ExploreGridTile'));

describe('Explore video tile', () => {
  it('asks for a frame of the clip, never for a player', () => {
    expect(tile).toMatch(/useVideoPoster\(/);
    expect(tile).not.toMatch(/VideoPreview|createVideoPlayer|useVideoPlayer|<VideoView/);
  });

  it('skips an HLS playlist, which has no frame to read', () => {
    expect(tile).toMatch(/videoContentKind\(clip\) !== 'hls'/);
  });

  it('draws the frame when it has one and the tint until then', () => {
    expect(tile).toMatch(/poster \? \(\s*<ExpoImage source=\{poster\}/);
    expect(tile).toMatch(/<LinearGradient/);
  });

  it('still shows the play badge over the frame', () => {
    expect(tile).toMatch(/<Play /);
  });
});
