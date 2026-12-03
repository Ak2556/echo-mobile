import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';

/**
 * 2026-12-03, owner's screenshot: Explore's video tiles were a tinted gradient with a play
 * button, while the feed showed a frame of the same clips. The grid tile never asked for one.
 */
describe('Explore grid video tile', () => {
  const src = readFileSync('app/(tabs)/explore.tsx', 'utf8');
  const tile = src.slice(src.indexOf('function ExploreVideoTile'), src.indexOf('function ExploreGridTile'));

  it('shows a frame from the clip, as the feed does', () => {
    expect(tile).toMatch(/useVideoPoster\(/);
    expect(tile).toMatch(/<ExpoImage source=\{poster\}/);
  });

  it('still mounts no player (a grid of players ran Android out of decoders, #30)', () => {
    expect(tile).not.toMatch(/VideoPreview|useVideoPlayer|<VideoView/);
  });
});
