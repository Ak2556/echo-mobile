import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The floating panel draws its header (grip, app name, switch and minimize buttons)
// and then the embedded mini-app below it. A mini-app taller than the body used to
// spill upward, paint over the header (later siblings paint on top) and take the
// taps meant for its buttons. The body must clip, so that cannot happen to any
// mini-app, whatever it computes its own size from.
describe('floating mini-app panel body', () => {
  const source = readFileSync(join(__dirname, '..', 'components', 'mini-apps', 'FloatingMiniApp.tsx'), 'utf8');

  it('clips what an embedded mini-app draws past its edges', () => {
    const body = source.match(/<View style=\{\{ flex: 1, paddingBottom: insets\.bottom[^}]*\}\}>\s*\{meta \?/);
    expect(body, 'the panel body view was not found; update this guard if it was restructured').not.toBeNull();
    expect(body![0]).toContain("overflow: 'hidden'");
  });
});
