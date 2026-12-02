/**
 * The small Markdown the preview understands, as plain data so it can be tested; the screen only draws it.
 */

export type InlineKind = 'text' | 'bold' | 'italic' | 'code' | 'strike' | 'link';
export interface InlineToken { kind: InlineKind; text: string; href?: string }

const INLINE = /(\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|~~[^~]+~~)/g;

/** Splits one line into text, **bold**, *italic*, `code`, ~~strike~~ and [links](url) runs. */
export function inlineTokens(text: string): InlineToken[] {
  return text.split(INLINE).filter(part => part !== '').map((part): InlineToken => {
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) return { kind: 'link', text: link[1], href: link[2] };
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return { kind: 'bold', text: part.slice(2, -2) };
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return { kind: 'italic', text: part.slice(1, -1) };
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return { kind: 'code', text: part.slice(1, -1) };
    if (part.length > 4 && part.startsWith('~~') && part.endsWith('~~')) return { kind: 'strike', text: part.slice(2, -2) };
    return { kind: 'text', text: part };
  });
}

export type LineKind =
  | { type: 'heading'; level: number; text: string }
  | { type: 'quote'; text: string }
  | { type: 'task'; done: boolean; text: string }
  | { type: 'bullet'; text: string }
  | { type: 'number'; num: string; text: string }
  | { type: 'rule' }
  | { type: 'blank' }
  | { type: 'paragraph'; text: string };

/** What one (non-code) line is. */
export function lineKind(line: string): LineKind {
  const heading = /^(#{1,6})\s+(.*)$/.exec(line);
  if (heading) return { type: 'heading', level: heading[1].length, text: heading[2] };
  const quote = /^>\s?(.*)$/.exec(line);
  if (quote) return { type: 'quote', text: quote[1] };
  // A rule before a bullet: "- - -" is a line, not a bullet holding "- -".
  if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return { type: 'rule' };
  const task = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
  if (task) return { type: 'task', done: task[1].toLowerCase() === 'x', text: task[2] };
  const bullet = /^[-*+]\s+(.*)$/.exec(line);
  if (bullet) return { type: 'bullet', text: bullet[1] };
  const numbered = /^(\d+)\.\s+(.*)$/.exec(line);
  if (numbered) return { type: 'number', num: numbered[1], text: numbered[2] };
  if (line.trim() === '') return { type: 'blank' };
  return { type: 'paragraph', text: line };
}
