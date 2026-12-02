import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The crop is native gestures and a manipulator call, so a unit test cannot drag a handle. These read the
 * source for what was wrong on a device and does not show in a screenshot; the geometry itself is tested in
 * lib/media/cropGeometry.test.ts.
 */
const editor = readFileSync('components/feed/PhotoEditor.tsx', 'utf8');
const crop = readFileSync('components/feed/InteractiveCrop.tsx', 'utf8');

describe('PhotoEditor crop', () => {
  it('turns the crop off when the editor closes', () => {
    // Backing out in the middle of a crop left `cropping` on, so the next photo opened straight onto the crop.
    const reset = editor.split('\n').find(line => line.includes('if (!visible || !uri)')) ?? '';
    expect(reset).toContain('setCropping(false)');
  });

  it('Done applies a crop that is framed instead of dropping it', () => {
    expect(editor).toMatch(/if \(cropping && pendingCrop\.current\)/);
    expect(editor).toMatch(/pendingRef=\{pendingCrop\}/);
  });

  it('does not re-render the crop on every touch for the hold-to-peek', () => {
    expect(editor).toMatch(/onPressIn=\{cropping \? undefined/);
    expect(editor).toMatch(/onPressOut=\{cropping \? undefined/);
  });
});

describe('InteractiveCrop', () => {
  it('keeps the box and every handle inside the inset', () => {
    expect(crop).toContain('moveRectInside(');
    expect(crop).toContain('resizeRectInside(');
    expect(crop).not.toMatch(/\bresizeRect\(/);
  });

  it('fits the photo inside the inset and reports the rectangle relative to it', () => {
    expect(crop).toMatch(/containFit\(inner, image\)/);
    expect(crop).toMatch(/padding: CROP_INSET/);
    expect(crop).toMatch(/x: x\.value - CROP_INSET/);
  });
});
