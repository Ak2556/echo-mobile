import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The crop is native gestures and a manipulator call, so a unit test cannot drag a handle. These read the
 * source for the behaviour that was wrong on a device and does not show in a screenshot; the geometry itself
 * is tested in lib/media/cropGeometry.test.ts.
 */
// Line endings normalised: a checkout with CRLF must not fail assertions that span lines.
const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const editor = read('components/feed/PhotoEditor.tsx');
const crop = read('components/feed/InteractiveCrop.tsx');

/** The source between two markers, to assert where something sits. */
function between(source: string, from: string, to: string): string {
  const a = source.indexOf(from);
  expect(a, `"${from}" is in the source`).toBeGreaterThanOrEqual(0);
  const b = source.indexOf(to, a + from.length);
  expect(b, `"${to}" comes after it`).toBeGreaterThan(a);
  return source.slice(a, b);
}

describe('free crop is the default', () => {
  it('shows the crop whenever the Crop tab is open, with no button to press first', () => {
    expect(editor).toMatch(/const cropOn = mode === 'transform' && !!cur;/);
    expect(editor).toMatch(/\) : cropOn \? \(\s*(\/\/[^\n]*\n\s*)*<InteractiveCrop/);
  });

  it('has no Free chip: free is what the tab is', () => {
    expect(editor).not.toMatch(/ttx\(\s*['"]Free['"]\s*\)/);
    expect(editor).not.toMatch(/setCropping|const \[cropping/);
  });

  it('opens on the Crop tab for every photo, with nothing carried over from the last one', () => {
    expect(editor).toMatch(/useState<Mode>\('transform'\)/);
    const reset = editor.split('\n').find(line => line.includes('if (!visible || !uri)')) ?? '';
    expect(reset).toContain("setMode('transform')");
    expect(reset).toContain('setShowRatios(false)');
    expect(reset).toContain('setCropEpoch(0)');
    expect(reset).toContain('setFinishing(false)');
  });

  it('does not re-render the crop on every touch for the hold-to-peek', () => {
    expect(editor).toMatch(/onPressIn=\{cropOn \? undefined/);
    expect(editor).toMatch(/onPressOut=\{cropOn \? undefined/);
  });
});

describe('aspect ratios are under More', () => {
  it('starts shut', () => {
    expect(editor).toMatch(/const \[showRatios, setShowRatios\] = useState\(false\);/);
  });

  it('draws the ratio chips only when More is open, and only there', () => {
    const open = between(editor, '{showRatios ? (', ') : (');
    expect(open).toContain('ASPECTS.map');
    expect(editor.match(/ASPECTS\.map/g)?.length).toBe(1);
  });

  it('keeps the row one height open or shut, so the crop above it is not resized and restarted', () => {
    expect(editor).toMatch(/height: 44, paddingHorizontal: 20, gap: 12/);
  });

  it('shuts again once a ratio is chosen, which crops what was framed', () => {
    expect(editor).toMatch(/setShowRatios\(false\); void afterCrop\(src => cropTo\(a\.ratio, src\)\)/);
  });
});

describe('a framed crop is never dropped silently', () => {
  it('goes in first when a turn, a flip or a ratio is pressed, which then act on the cropped copy', () => {
    const after = between(editor, 'const afterCrop = async', 'const goToMode = async');
    expect(after).toMatch(/const source = await flushCrop\(\);/);
    expect(after).toMatch(/if \(mine === session\.current && source\) act\(source\);/);
    for (const op of ['rotate: -90', 'rotate: 90', 'FlipType.Horizontal', 'FlipType.Vertical']) {
      expect(editor, op).toMatch(new RegExp(`afterCrop\\(src => runTransform\\([^\\n]*${op.replace(/[.:-]/g, m => `\\${m}`)}[^\\n]*src\\)\\)`));
    }
  });

  it('goes in when the person leaves the Crop tab, and every tab button goes through that', () => {
    const body = between(editor, 'const goToMode = async', 'const handleDone');
    expect(body).toContain("if (mode === 'transform')");
    expect(body).toContain('await flushCrop()');
    expect(editor).not.toMatch(/onPress=\{\(\) => setMode\(/);
    expect(editor.match(/void goToMode\(/g)?.length).toBe(5);
  });

  it('goes in on Done, which then finishes', () => {
    const body = between(editor, 'const handleDone = async', 'useEffect(() => {\n    if (finishing');
    expect(body).toMatch(/if \(cropOn\) \{[\s\S]*?await flushCrop\(\)/);
    expect(body).toMatch(/onDone\(work\.uri, sizeOf\(work\)\)/);
    expect(editor).toMatch(/pendingRef=\{pendingCrop\}/);
  });

  it('is baked with the colour edits even when Done is pressed on the Crop tab', () => {
    // The Skia preview that bakes them is not on screen there, so it is mounted out of sight and the
    // editor finishes once it can bake. Done used to return without finishing.
    expect(editor).toMatch(/setFinishing\(true\);\s*return;/);
    expect(editor).toMatch(/\{finishing && cur && SKIA_OK && Sk \?/);
    // Whether or not its handle is there: finishing without the edits, with a message, beats a editor that
    // has shut every button and never finishes.
    expect(editor).toMatch(/if \(finishing\) void bakeAndFinish\(\);/);
  });

  it('shuts the buttons that would start something else while it finishes', () => {
    expect(editor).toMatch(/if \(!cur \|\| busy \|\| finishing\) return;/);
    expect(editor).toMatch(/const afterCrop = async \(act: \(source: WorkingCopy\) => unknown\) => \{\s*if \(busy \|\| finishing\) return;/);
    expect(editor).toMatch(/if \(next === mode \|\| finishing\) return;/);
    expect(editor).toMatch(/disabled=\{!cur \|\| busy \|\| finishing\}/);
  });

  it('says so when an edit or the bake fails, instead of carrying on as if nothing was asked', () => {
    const transform = between(editor, 'const runTransform = async', 'const cropTo = ');
    expect(transform).toMatch(/catch \{[^}]*tell\(/s);
    expect(transform).toMatch(/if \(!m\) \{ tell\(/);
    // The bake is followed by the editor closing, so that message is the app's toast, which shows over the
    // composer once the editor has gone.
    const bake = between(editor, 'const bakeAndFinish = async', 'const handleDone = async');
    expect(bake).toMatch(/showToast\(ttx\("The colour, drawing and text edits couldn't be applied/);
  });

  it('tells the person inside the editor while it stays open: the app\'s toast is under its Modal', () => {
    // Seen on a device: a toast raised while the editor was open never appeared.
    expect(editor).toMatch(/const tell = \(message: string\) => \{/);
    expect(editor).toMatch(/AccessibilityInfo\.announceForAccessibility\(message\)/);
    expect(editor).toMatch(/\{notice \? \(/);
    expect(editor).toMatch(/pointerEvents="none" style=\{\{ position: 'absolute', top: 8/);
    expect(editor).toMatch(/accessibilityRole="alert" accessibilityLiveRegion="polite"/);
    // An off-photo box is told in the editor; only Done, which closes it, adds a toast, so that a Cancel pressed
    // soon after does not raise a toast over the composer for an edit that was thrown away.
    const apply = between(editor, 'const applyInteractiveCrop = async', 'const flushCrop');
    expect(apply).toMatch(/boxMissed\.current = true;\s*tell\(offPhotoNotice\(\)\);/);
    expect(apply).not.toContain('showToast(');
    expect(between(editor, 'const handleDone = async', 'useEffect(() => {\n    if (finishing')).toMatch(/if \(boxMissed\.current\) showToast\(offPhotoNotice\(\), 'Crop'\);/);
    expect(between(editor, 'const flushCrop = async', 'const afterCrop = async')).toMatch(/boxMissed\.current = false;/);
    // The only toasts are on the paths that close the editor straight after: the off-photo one on Done, the failed
    // bake, and the two "needs the latest build" ones.
    expect(editor.match(/showToast\(/g)?.length).toBe(4);
  });

  it('leaves the colour Reset off the Crop tab, where it would resize the preview under a framed box', () => {
    expect(editor).toMatch(/\{colorDirty && mode !== 'transform' && \(\s*<ModeTab label=\{ttx\("RESET"\)\}/);
  });

  it('tells the caller what size it made, so a crop is shown in its own shape', () => {
    expect(editor).toMatch(/onDone: \(uri: string, size\?: EditedSize\) => void;/);
    expect(editor).toMatch(/onDone\(work\.uri, sizeOf\(work\)\);/);
    // Both call sites: the end of handleDone (crop, another tab, Done) and the bake's fallback.
    expect(editor.match(/onDone\(cur\.uri, sizeOf\(cur\)\);/g)?.length).toBe(2);
    expect(editor).toMatch(/onDone\(baked\.uri, \{ width: baked\.width, height: baked\.height \}\);/);
    expect(editor).toMatch(/return \{ uri: out, width: w, height: h \};/);
    // A file the editor could not read is sized 1x1; that is not the photo's shape.
    expect(editor).toMatch(/copy\.w > 1 && copy\.h > 1/);
  });

  it('gives each working photo its own Skia preview, which has no image until it is the right one', () => {
    // Skia's useImage keeps the previous file until the new one decodes, and bake() read it.
    expect(editor.match(/<SkiaColorPreview\s+key=\{cur\.uri\}/g)?.length).toBe(2);
  });

  it('leaves an untouched box alone instead of re-encoding the photo for nothing', () => {
    expect(editor).toMatch(/if \(coversWholeImage\(pixels, image\)\) return cur;/);
  });

  it('does not crop a photo to a sliver because the box is not over it', () => {
    const apply = between(editor, 'const applyInteractiveCrop = async', 'const flushCrop');
    expect(apply).toMatch(/if \(!boxOverlapsImage\(rect, area, image, view\)\) \{[^}]*return cur;/s);
    // The check comes before the crop is worked out, which would answer with a one-pixel strip.
    expect(apply.indexOf('boxOverlapsImage(')).toBeLessThan(apply.indexOf('screenRectToImageCrop('));
  });

  it('does not reset the photo under a transform that is still running', () => {
    expect(editor).toMatch(/if \(!baseRef\.current \|\| busy \|\| finishing\) return;/);
  });

  it('lets Cancel be final: work still running for a closed photo is dropped, not handed on', () => {
    // Without this a bake that was running when Cancel was pressed went on to call onDone, and the composer
    // took an edit the person had just cancelled; a transform wrote into the next photo's working copy.
    expect(editor).toMatch(/const session = useRef\(0\);/);
    expect(editor).toMatch(/useEffect\(\(\) => \{\s*session\.current \+= 1;/);
    const transform = between(editor, 'const runTransform = async', 'const cropTo = ');
    expect(transform).toMatch(/if \(mine !== session\.current\) return null;[^\n]*\n\s*const next = /);
    const bake = between(editor, 'const bakeAndFinish = async', 'const handleDone = async');
    expect(bake).toMatch(/if \(mine !== session\.current\) return;[^\n]*\n\s*if \(baked\) \{ onDone\(/);
    const done = between(editor, 'const handleDone = async', 'useEffect(() => {\n    if (finishing');
    expect(done).toMatch(/const work = await flushCrop\(\);\s*if \(mine !== session\.current \|\| !work\) return;/);
    expect(between(editor, 'const goToMode = async', 'const patchAdjust')).toMatch(/if \(mine !== session\.current \|\| \(cur && !flushed\)\) return;\s*setShowRatios\(false\);/);
  });

  it('does not let a closed photo\'s late work speak for, or end, the next one', () => {
    // A failure after Cancel put its notice on the next photo, and its "not busy any more" cleared the flag
    // of work the reopened editor had started itself.
    const transform = between(editor, 'const runTransform = async', 'const cropTo = ');
    expect(transform).toMatch(/if \(mine === session\.current\) tell\(/);
    expect(transform).toMatch(/finally \{[^}]*if \(mine === session\.current\) setBusy\(false\);/s);
    const bake = between(editor, 'const bakeAndFinish = async', 'const handleDone = async');
    expect(bake).toMatch(/finally \{[^}]*if \(mine === session\.current\) \{ setBusy\(false\); setFinishing\(false\); \}/s);
  });

  it('stays where it is, box and all, when the framed crop could not be applied', () => {
    // A failed crop used to fall back to the uncropped photo, so Done closed the editor on it and a tab
    // switch dropped the box, with the message about the failure going with them.
    const flush = between(editor, 'const flushCrop = async', 'const afterCrop = async');
    expect(flush).toMatch(/\?\? null;/);
    expect(flush).not.toMatch(/\?\? cur/);
    // With no crop registered yet (the frames after a remount) there is nothing to apply, and that is not a failure.
    expect(flush).toMatch(/if \(!cropOn \|\| !pendingCrop\.current\) return cur;/);
    expect(between(editor, 'const handleDone = async', 'useEffect(() => {\n    if (finishing')).toMatch(/!work\) return;/);
    expect(between(editor, 'const afterCrop = async', 'const goToMode = async')).toMatch(/&& source\) act\(source\)/);
  });

  it('remounts the crop for a new working photo, and for Reset', () => {
    // It seeds its box from the photo it is first shown, so a turn or a ratio crop left it in the old photo's shape.
    expect(editor).toMatch(/key=\{`\$\{cur\.uri\}:\$\{cropEpoch\}`\}/);
    expect(editor).toMatch(/onReset=\{\(\) => setCropEpoch\(e => e \+ 1\)\}/);
    const reset = between(editor, 'const resetTransform = () => {', 'const bakeAndFinish');
    expect(reset).toContain('setCropEpoch(e => e + 1)');
  });
});

describe('the Skia bake', () => {
  it('reads the latest edits rather than those from when its handle was made', () => {
    // The handle was rebuilt only when the image, matrix or vignette changed, so text typed or a stroke drawn
    // since never reached the saved photo.
    expect(editor).toMatch(/const live = useRef\(\{ img, failed, matrix, vignette, drawPaths, overlayText, textPos, textColor, boxW, fontPreview \}\);/);
    expect(editor).toMatch(/live\.current = \{ img, failed, matrix, vignette, drawPaths, overlayText, textPos, textColor, boxW, fontPreview \};/);
    const deps = editor.split('\n').find(line => line.includes('}), [drawAsImage, SkImageComp')) ?? '';
    expect(deps, 'the handle\'s dependency list is still found').not.toBe('');
    expect(deps).not.toMatch(/\b(img|matrix|vignette)\b/);
    // And bake() really reads from the ref: without this line it would use what was captured when the handle was made.
    expect(editor).toMatch(/const \{ img, matrix, vignette, drawPaths, overlayText, textPos, textColor, boxW, fontPreview \} = live\.current;/);
  });

  it('waits for the photo, and the font when there is text, instead of baking nothing or baking without it', () => {
    expect(editor).toMatch(/const notReady = \(\) => !live\.current\.img \|\| \(!!live\.current\.overlayText && !live\.current\.fontPreview\);/);
    expect(editor).toMatch(/while \(notReady\(\) && !live\.current\.failed && Date\.now\(\) < deadline\)/);
  });

  it('does not wait for a photo Skia cannot decode', () => {
    expect(editor).toMatch(/const failed = !img && failedUri === uri;/);
  });
});

describe('the composer', () => {
  const composer = read('app/create-post.tsx');

  it('takes the size the editor made, and keeps no part of the picker\'s description of the old photo', () => {
    expect(composer).toMatch(/const applyEdit = \(uri: string, size\?: \{ width: number; height: number \}\) => \{/);
    expect(composer).toMatch(/setImages\(prev => withEditedPhoto\(prev, editingIndex, \{ uri, \.\.\.size \}\)\);/);
    // The old line only replaced the uri, which left the picked photo's width and height behind.
    expect(composer).not.toMatch(/\{ \.\.\.img, uri, base64: null \}/);
  });
});

describe('reach and labels on what is now the default tab', () => {
  it('keeps Apply inside the crop bar at a large system font size, and gives Reset and Apply a finger\'s room', () => {
    // The hint gives way; without that, Apply was pushed past the bar's edge on a 360 dp phone at the largest font.
    expect(crop).toMatch(/flexShrink: 1, color: 'rgba\(255,255,255,0\.45\)'[^\n]*numberOfLines=\{2\}/);
    expect(crop.match(/hitSlop=\{14\}/g)?.length).toBe(2);
  });

  it('gives the More button the name it shows, so voice control can say Less as well as More, and room to hit', () => {
    expect(editor).toMatch(/accessibilityLabel=\{showRatios \? ttx\('Less crop options: aspect ratios'\) : ttx\('More crop options: aspect ratios'\)\}/);
    // The pill and the six chips are about 36 dp tall in a 44 dp row.
    expect(editor.match(/hitSlop=\{\{ top: 4, bottom: 4 \}\}/g)?.length).toBe(2);
  });

  it('translates what a screen reader says for a ratio and the two "needs the latest build" toasts', () => {
    expect(editor).toMatch(/accessibilityLabel=\{`\$\{ttx\('Crop'\)\} \$\{a\.label\}`\}/);
    expect(editor).not.toMatch(/showToast\('Color edits/);
  });

  it('draws the notice on a dark pill, which stays readable over a bright photo', () => {
    expect(editor).toMatch(/backgroundColor: 'rgba\(28,28,30,0\.94\)', borderWidth: 1/);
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

  it('offers Reset and Apply, with labels for a screen reader', () => {
    expect(crop).toContain("ttx('Reset the crop')");
    expect(crop).toContain("ttx('Apply the crop')");
    expect(crop).toContain('onPress={onReset}');
  });
});
