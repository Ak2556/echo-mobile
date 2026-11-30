import { describe, expect, it } from 'vitest';
import { inlineTokens, lineKind } from './markdownLite';

describe('inlineTokens', () => {
  it('bold, italic, code, strike and links', () => {
    expect(inlineTokens('a **b** *c* `d` ~~e~~ [f](https://x.y)')).toEqual([
      { kind: 'text', text: 'a ' }, { kind: 'bold', text: 'b' }, { kind: 'text', text: ' ' },
      { kind: 'italic', text: 'c' }, { kind: 'text', text: ' ' }, { kind: 'code', text: 'd' }, { kind: 'text', text: ' ' },
      { kind: 'strike', text: 'e' }, { kind: 'text', text: ' ' }, { kind: 'link', text: 'f', href: 'https://x.y' },
    ]);
  });
  it('plain text and unmatched markers stay as text', () => {
    expect(inlineTokens('2 * 3 and a_b')).toEqual([{ kind: 'text', text: '2 * 3 and a_b' }]);
    expect(inlineTokens('')).toEqual([]);
  });
});

describe('lineKind', () => {
  it('headings 1 to 6, with their text', () => {
    expect(lineKind('# One')).toEqual({ type: 'heading', level: 1, text: 'One' });
    expect(lineKind('#### Four')).toEqual({ type: 'heading', level: 4, text: 'Four' });
    expect(lineKind('###### Six')).toEqual({ type: 'heading', level: 6, text: 'Six' });
    expect(lineKind('#NoSpace')).toEqual({ type: 'paragraph', text: '#NoSpace' });
  });
  it('quotes with or without the space', () => {
    expect(lineKind('> hi')).toEqual({ type: 'quote', text: 'hi' });
    expect(lineKind('>hi')).toEqual({ type: 'quote', text: 'hi' });
  });
  it('task items, bullets and numbered items', () => {
    expect(lineKind('- [ ] todo')).toEqual({ type: 'task', done: false, text: 'todo' });
    expect(lineKind('* [x] done')).toEqual({ type: 'task', done: true, text: 'done' });
    expect(lineKind('- item')).toEqual({ type: 'bullet', text: 'item' });
    expect(lineKind('+ item')).toEqual({ type: 'bullet', text: 'item' });
    expect(lineKind('12. twelve')).toEqual({ type: 'number', num: '12', text: 'twelve' });
  });
  it('rules, blanks and paragraphs', () => {
    for (const r of ['---', '***', '___', '- - -', '----']) expect(lineKind(r), r).toEqual({ type: 'rule' });
    expect(lineKind('')).toEqual({ type: 'blank' });
    expect(lineKind('   ')).toEqual({ type: 'blank' });
    expect(lineKind('just words')).toEqual({ type: 'paragraph', text: 'just words' });
  });
});
