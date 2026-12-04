import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// On Android a React Native <Modal> is its own native window, so the GestureHandlerRootView at the top of the
// app (app/_layout.tsx) does not reach inside it. A GestureDetector in a Modal with no root of its own never
// receives a touch there: pinch, drag and double-tap are all dead, while iOS, which draws a Modal into the same
// view hierarchy, works. The full-screen photo viewer had no pinch to zoom on Android for that reason, and the
// Echo Actions sheet's drag to dismiss did nothing. PhotoEditor and VideoTrimmer wrap their Modal's content in
// a root for the same reason.
//
// The check is per file, because the detector is often in a child component the Modal renders (the viewer's
// ZoomableImage), which a search between <Modal> and </Modal> would miss: a file that draws a Modal and uses a
// GestureDetector must have a GestureHandlerRootView.

const ROOT = process.cwd();

/** Files that have both, and are right not to have a root. Each says why, and the test checks the why. */
const ALLOWED: Record<string, string> = {
  'app/messages/[id].tsx': 'its GestureDetector is the swipe-to-reply on a bubble in the message list, outside every Modal',
};

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...sources(rel));
    else if (/\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name)) out.push(rel);
  }
  return out;
}

const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

/** Draws a Modal and uses a GestureDetector, with no gesture root anywhere in the file. */
export function needsGestureRoot(source: string): boolean {
  return source.includes('<Modal') && source.includes('<GestureDetector') && !source.includes('<GestureHandlerRootView');
}

/** A <GestureDetector> written directly between a <Modal> and its </Modal>. */
export function gestureInsideModal(source: string): boolean {
  let at = 0;
  for (;;) {
    const open = source.indexOf('<Modal', at);
    if (open === -1) return false;
    const close = source.indexOf('</Modal>', open);
    if (close === -1) return false;
    if (source.slice(open, close).includes('<GestureDetector')) return true;
    at = close + '</Modal>'.length;
  }
}

describe('gestures in a Modal have a gesture root of their own', () => {
  it('no file draws a Modal and uses a GestureDetector without a GestureHandlerRootView', () => {
    const offenders = ['app', 'components']
      .flatMap(d => sources(d))
      .filter(rel => !(rel in ALLOWED) && needsGestureRoot(read(rel)));
    expect(offenders, 'wrap the Modal content in <GestureHandlerRootView style={{ flex: 1 }}>').toEqual([]);
  });

  it('each exception is still true: its detector is not inside a Modal', () => {
    for (const [rel, why] of Object.entries(ALLOWED)) {
      const source = read(rel);
      expect(source.includes('<GestureDetector'), `${rel}: ${why}`).toBe(true);
      expect(gestureInsideModal(source), `${rel}: ${why}`).toBe(false);
    }
  });

  it('the photo viewer and the Echo Actions sheet, the two that were broken, have one that is balanced', () => {
    for (const rel of ['components/ui/ZoomableImageViewer.tsx', 'components/ai/ActionCenter.tsx']) {
      const source = read(rel);
      expect(source, rel).toContain('<Modal');
      expect(source, rel).toContain('<GestureDetector');
      expect(source, rel).toContain('<GestureHandlerRootView');
      expect(source.match(/<GestureHandlerRootView/g)?.length, rel).toBe(source.match(/<\/GestureHandlerRootView>/g)?.length);
    }
  });

  it('knows a bare case from a covered one, including a detector in a child component', () => {
    const bare = '<Modal visible><ZoomableImage /></Modal>\nfunction ZoomableImage() { return <GestureDetector gesture={g}><View /></GestureDetector>; }';
    expect(needsGestureRoot(bare)).toBe(true);
    expect(needsGestureRoot(bare.replace('<Modal visible>', '<Modal visible><GestureHandlerRootView>').replace('</Modal>', '</GestureHandlerRootView></Modal>'))).toBe(false);
    expect(needsGestureRoot('<Modal><View /></Modal>')).toBe(false);
    expect(needsGestureRoot('<GestureDetector gesture={g}><View /></GestureDetector>')).toBe(false);
    expect(gestureInsideModal('<Modal><GestureDetector /></Modal>')).toBe(true);
    expect(gestureInsideModal('<GestureDetector /><Modal><View /></Modal>')).toBe(false);
  });
});
