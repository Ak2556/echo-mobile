/**
 * Pretty-prints or minifies JSON text without parsing it into values and writing it back.
 *
 * Parse then stringify changes the data: 12345678901234567890 becomes 12345678901234567000 (a number
 * past 2^53 cannot be held), 1.0 becomes 1, and a repeated key disappears. Here the text is only checked
 * (JSON.parse, so the error message is the engine's) and then re-spaced, so every string and number
 * literal comes out exactly as it went in.
 */

export type JsonMode = 'pretty' | 'minified';

/** The re-spaced text, or null when `text` is not valid JSON. */
export function formatJson(text: string, mode: JsonMode, indent = 2): string | null {
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const pretty = mode === 'pretty';
  const pad = (depth: number) => ' '.repeat(depth * indent);
  let out = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      // copy the whole string verbatim, honouring escapes
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (ch === '{' || ch === '[') {
      let k = i + 1;
      while (k < text.length && /\s/.test(text[k])) k++;
      if (text[k] === (ch === '{' ? '}' : ']')) {
        out += ch + text[k]; // empty container stays on one line
        i = k;
      } else {
        depth++;
        out += pretty ? `${ch}\n${pad(depth)}` : ch;
      }
    } else if (ch === '}' || ch === ']') {
      depth--;
      out += pretty ? `\n${pad(depth)}${ch}` : ch;
    } else if (ch === ',') {
      out += pretty ? `,\n${pad(depth)}` : ',';
    } else if (ch === ':') {
      out += pretty ? ': ' : ':';
    } else if (!/\s/.test(ch)) {
      out += ch; // number, true, false, null: as written
    }
  }
  return out;
}
