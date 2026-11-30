import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./miniAppSync', () => ({ pullMiniAppIfNewer: vi.fn(), pushMiniApp: vi.fn() }));

import { continueList, previewLines, titleFromBody, toggleChecklistLine } from './notes';

describe('toggleChecklistLine', () => {
  const body = 'Groceries\n- [ ] milk\n- [x] eggs\n\n- [ ] bread';
  it('ticks and unticks the line asked for', () => {
    expect(toggleChecklistLine(body, 1)).toBe('Groceries\n- [x] milk\n- [x] eggs\n\n- [ ] bread');
    expect(toggleChecklistLine(body, 2)).toBe('Groceries\n- [ ] milk\n- [ ] eggs\n\n- [ ] bread');
    expect(toggleChecklistLine(body, 4)).toBe('Groceries\n- [ ] milk\n- [x] eggs\n\n- [x] bread');
  });
  it('leaves a line that is not a checkbox alone', () => {
    expect(toggleChecklistLine(body, 0)).toBe(body);
    expect(toggleChecklistLine(body, 99)).toBe(body);
  });
});

describe('previewLines', () => {
  it('marks checkbox lines with their real line index, skipping blanks', () => {
    const { lines, more } = previewLines('Plan\n\n- [ ] a\n- [x] b', 5);
    expect(lines).toEqual([
      { text: 'Plan' },
      { text: 'a', check: { index: 2, done: false } },
      { text: 'b', check: { index: 3, done: true } },
    ]);
    expect(more).toBe(0);
  });
  it('counts what did not fit', () => {
    const body = Array.from({ length: 8 }, (_, i) => `- [ ] item ${i}`).join('\n');
    const r = previewLines(body, 5);
    expect(r.lines).toHaveLength(5);
    expect(r.more).toBe(3);
  });
  it('turns bullets and headings into prose', () => {
    expect(previewLines('## Title\n- point', 5).lines.map(l => l.text)).toEqual(['Title', '• point']);
  });
});

describe('continueList', () => {
  it('Enter after a checkbox item starts the next one', () => {
    expect(continueList('- [ ] milk', '- [ ] milk\n')).toBe('- [ ] milk\n- [ ] ');
    expect(continueList('- [x] milk', '- [x] milk\n')).toBe('- [x] milk\n- [ ] ');
  });
  it('continues bullets and numbered lists', () => {
    expect(continueList('- a', '- a\n')).toBe('- a\n- ');
    expect(continueList('1. a\n2. b', '1. a\n2. b\n')).toBe('1. a\n2. b\n3. ');
  });
  it('keeps indentation', () => {
    expect(continueList('  - a', '  - a\n')).toBe('  - a\n  - ');
  });
  it('Enter on an empty item ends the list', () => {
    expect(continueList('- [ ] milk\n- [ ] ', '- [ ] milk\n- [ ] \n')).toBe('- [ ] milk\n');
    expect(continueList('- ', '- \n')).toBe('');
  });
  it('leaves everything else alone', () => {
    expect(continueList('hello', 'hello\n')).toBe('hello\n');
    expect(continueList('- a', '- ab')).toBe('- ab');
    // a newline typed mid-text is not touched (the cursor would land in the wrong place)
    expect(continueList('- a\nb', '- a\n\nb')).toBe('- a\n\nb');
    expect(continueList('- ab', '- a\nb')).toBe('- a\nb');
  });
});

describe('titleFromBody', () => {
  it('is the first line, trimmed to 48 characters', () => {
    expect(titleFromBody('Call Ma\nabout the trip')).toBe('Call Ma');
    expect(titleFromBody('x'.repeat(60))).toBe(`${'x'.repeat(45)}...`);
    expect(titleFromBody('   ')).toBe('');
  });
});
