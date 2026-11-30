import { describe, expect, it } from 'vitest';
import { formatJson } from './jsonFormat';

const docs = [
  '{"a":1,"b":[1,2,{"c":null}],"d":"x y","e":{}}',
  '[]', '{}', '[1,2,3]', '"just a string"', '0', 'false', 'null',
  '{"nested":{"deeper":{"deepest":[true,false,null,"a,b:c{d}"]}}}',
  '  {\n "spaced" :  [ 1 , 2 ]\n}  ',
];

describe('formatJson', () => {
  it('matches JSON.stringify for ordinary documents, pretty and minified', () => {
    for (const d of docs) {
      expect(formatJson(d, 'pretty'), d).toBe(JSON.stringify(JSON.parse(d), null, 2));
      expect(formatJson(d, 'minified'), d).toBe(JSON.stringify(JSON.parse(d)));
    }
  });

  it('keeps string escapes and number spellings as written', () => {
    const src = '{"esc":"quote \\" and \\\\ and \\u00e9 and , : { }","n":-1.5e3}';
    expect(formatJson(src, 'minified')).toBe(src);
    expect(formatJson(src, 'pretty')).toBe('{\n  "esc": "quote \\" and \\\\ and \\u00e9 and , : { }",\n  "n": -1.5e3\n}');
  });

  it('keeps numbers past 2^53 exactly (parse + stringify would change them)', () => {
    const out = formatJson('{"id":12345678901234567890,"price":1.10,"x":1e2}', 'pretty')!;
    expect(out).toContain('12345678901234567890');
    expect(out).toContain('1.10');
    expect(out).toContain('1e2');
    expect(JSON.stringify(JSON.parse('{"id":12345678901234567890}'))).not.toContain('12345678901234567890');
  });

  it('keeps a repeated key', () => {
    expect(formatJson('{"a":1,"a":2}', 'minified')).toBe('{"a":1,"a":2}');
  });

  it('valid-but-falsy documents are valid', () => {
    expect(formatJson('0', 'pretty')).toBe('0');
    expect(formatJson('false', 'pretty')).toBe('false');
    expect(formatJson('null', 'minified')).toBe('null');
    expect(formatJson('""', 'minified')).toBe('""');
  });

  it('invalid JSON is null', () => {
    expect(formatJson('{"a":}', 'pretty')).toBeNull();
    expect(formatJson('{a:1}', 'pretty')).toBeNull();
    expect(formatJson("{'a':1}", 'pretty')).toBeNull();
    expect(formatJson('[1,2', 'pretty')).toBeNull();
  });
});
