import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { translate, type TranslationKey } from './i18n';
import { GENERATED } from './i18nGenerated';
import { APP_LANGUAGES, type AppLanguageCode } from './languages';

/**
 * The sign-in screen is the first thing a person sees, and 24 of its 25 static translation blocks
 * were corrupt: words cut off mid-word ("Al continuar aceptas nuestr"), Bengali text inside the
 * Spanish and Gujarati blocks, HTML ("<span class = count> </span> পরে আবা"), a countdown that was
 * only "{count}". hindiStatic.test.ts pins every Hindi value; this file checks the shape of every
 * language so that damage cannot come back unnoticed. It reads lib/i18n/i18n.ts as text, like the
 * Hindi test, because AUTH_TRANSLATIONS is not exported.
 *
 * A key may be left out of a language on purpose when nobody could vouch for the phrase: translate()
 * then falls through to the runtime-translated cache and finally to English, which is better than
 * wrong text. List it in INTENTIONALLY_ABSENT so the omission is visible in review.
 */
const INTENTIONALLY_ABSENT: Partial<Record<AppLanguageCode, readonly string[]>> = {};

const src = readFileSync(join(process.cwd(), 'lib/i18n/i18n.ts'), 'utf8');

const STRING = String.raw`(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')`;
const ENTRY = new RegExp(String.raw`^\s*'(auth\.[^']+)':\s*${STRING}`, 'gm');

function parseAuthEntries(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const m of text.matchAll(ENTRY)) entries.set(m[1], m[2] ?? m[3]);
  return entries;
}

function englishAuth(): Map<string, string> {
  const start = src.indexOf('const BASE_TRANSLATIONS');
  return parseAuthEntries(src.slice(start, src.indexOf('} as const;', start)));
}

function authBlocks(): Map<string, Map<string, string>> {
  const start = src.indexOf('const AUTH_TRANSLATIONS');
  const end = src.indexOf('\n};', start);
  const body = src.slice(start, end);
  const heads = [...body.matchAll(/^ {2}([a-z]{2,3}): \{$/gm)];
  const blocks = new Map<string, Map<string, string>>();
  heads.forEach((head, i) => {
    const from = head.index! + head[0].length;
    const to = i + 1 < heads.length ? heads[i + 1].index! : body.length;
    blocks.set(head[1], parseAuthEntries(body.slice(from, to)));
  });
  return blocks;
}

/** The script each language writes its letters in. Anything else inside a block is a defect. */
const LATIN = /\p{Script=Latin}/u;
const SCRIPT: Record<Exclude<AppLanguageCode, 'en'>, RegExp> = {
  hi: /\p{Script_Extensions=Devanagari}/u,
  mr: /\p{Script_Extensions=Devanagari}/u,
  ne: /\p{Script_Extensions=Devanagari}/u,
  bn: /\p{Script_Extensions=Bengali}/u,
  as: /\p{Script_Extensions=Bengali}/u,
  te: /\p{Script_Extensions=Telugu}/u,
  ta: /\p{Script_Extensions=Tamil}/u,
  kn: /\p{Script_Extensions=Kannada}/u,
  ml: /\p{Script_Extensions=Malayalam}/u,
  gu: /\p{Script_Extensions=Gujarati}/u,
  pa: /\p{Script_Extensions=Gurmukhi}/u,
  or: /\p{Script_Extensions=Oriya}/u,
  ur: /\p{Script_Extensions=Arabic}/u,
  ar: /\p{Script_Extensions=Arabic}/u,
  ja: /[\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Han}]/u,
  ko: /\p{Script_Extensions=Hangul}/u,
  zh: /\p{Script_Extensions=Han}/u,
  ru: /\p{Script_Extensions=Cyrillic}/u,
  es: LATIN,
  fr: LATIN,
  de: LATIN,
  pt: LATIN,
  id: LATIN,
  tr: LATIN,
  vi: LATIN,
};

/**
 * Viramas that never end a word in the script they belong to, so a value ending in one was cut.
 * Left out on purpose: Telugu, Kannada, Tamil and Malayalam, where a final virama is ordinary
 * ("ఫోన్", "ಕೋಡ್", "இல்", "കോഡ്").
 */
const FINAL_VIRAMA = /[्্੍્୍]$/u;
/** Nepali polite imperatives end in a real Devanagari virama ("गर्नुहोस्"). */
const NEPALI_IMPERATIVE = /नुहोस्$/u;

const placeholdersOf = (value: string) => (value.match(/\{[^{}]*\}/g) ?? []).sort();

/** Everything that is not part of the language's own words: placeholders, the unit "s" after one, and brand names. */
const withoutNeutral = (value: string) => value.replace(/\{[^{}]*\}s?/g, '').replace(/Google/g, '');

function problemsWith(lang: Exclude<AppLanguageCode, 'en'>, value: string, english: string | undefined): string[] {
  const found: string[] = [];
  if (value.trim() === '') found.push('is empty');
  if (value !== value.trim()) found.push('has leading or trailing space');
  if (/\s{2,}/.test(value)) found.push('has a run of spaces');
  if (/[<>]/.test(value)) found.push('contains < or > (markup)');
  if (/[�]|\?\?|Ã|à¤|â€/.test(value)) found.push('contains mojibake or replacement characters');

  if (english !== undefined) {
    const want = placeholdersOf(english).join(',');
    const got = placeholdersOf(value).join(',');
    if (want !== got) found.push(`placeholders [${got}] differ from English [${want}]`);
    // Only for phrases long enough that this cannot be a coincidence: pt "Erro" is a correct "Error".
    if (english.length >= 8 && value === english.slice(0, -1)) found.push('is the English text minus its last character');
  }

  const letters = [...withoutNeutral(value)].filter((c) => /\p{L}/u.test(c));
  if (letters.length === 0) found.push('has no words, only placeholders, digits or punctuation');
  const foreign = [...new Set(letters.filter((c) => !SCRIPT[lang].test(c)))];
  if (foreign.length > 0) found.push(`has letters outside the ${lang} script: ${foreign.slice(0, 6).join('')}`);

  if (FINAL_VIRAMA.test(value) && !(['ne', 'mr'].includes(lang) && NEPALI_IMPERATIVE.test(value))) {
    found.push('ends in a bare virama (a cut-off word)');
  }
  return found;
}

describe('sign-in translations: the checker itself', () => {
  // Real defects found in the old blocks. If the checker ever stops catching these it is broken.
  const cases: [Exclude<AppLanguageCode, 'en'>, string, string, RegExp][] = [
    ['es', 'দিয়ে চালিয়ে যা', 'Continue with Google', /outside the es script/], // Bengali inside the Spanish block
    ['gu', 'কোড পাঠা', 'Send code', /outside the gu script/],
    ['pa', 'কোড পাঠা', 'Send code', /outside the pa script/],
    ['ru', 'Resend code', 'Resend code', /outside the ru script/],
    ['mr', 'डेमो साइन-इन अनुपलब्', 'Demo sign-in unavailable', /bare virama/], // cut mid-word
    ['hi', 'जारी रख्', 'Continue', /bare virama/],
    ['bn', '<span class = count> </span> পরে আবা', 'Resend in {count}s', /markup/],
    ['ml', '{count}', 'Resend in {count}s', /no words/], // a countdown with no word
    ['de', 'Erneut senden in', 'Resend in {count}s', /placeholders/], // lost the {count}
    ['es', 'By continuing you agree to ou', 'By continuing you agree to our', /last character/], // the old bug's exact signature
  ];
  for (const [lang, value, english, expected] of cases) {
    it(`flags ${lang}: ${JSON.stringify(value)}`, () => {
      expect(problemsWith(lang, value, english).join('; ')).toMatch(expected);
    });
  }

  it('accepts a Nepali polite imperative that ends in a virama', () => {
    expect(problemsWith('ne', 'कोड पठाउनुहोस्', 'Send code')).toEqual([]);
  });

  it('accepts a Latin brand name and the unit after a placeholder', () => {
    expect(problemsWith('hi', 'Google से जारी रखें', 'Continue with Google')).toEqual([]);
    expect(problemsWith('hi', '{count}s में फिर भेजें', 'Resend in {count}s')).toEqual([]);
    expect(problemsWith('te', 'ఫోన్', 'phone')).toEqual([]); // final virama is ordinary in Telugu
  });
});

describe('sign-in translations: every language', () => {
  const english = englishAuth();
  const blocks = authBlocks();
  const codes = APP_LANGUAGES.map((l) => l.code).filter((c): c is Exclude<AppLanguageCode, 'en'> => c !== 'en');

  it('reads the English source and has a block for every language', () => {
    expect(english.size).toBeGreaterThanOrEqual(35);
    expect([...blocks.keys()].sort()).toEqual([...codes].sort());
  });

  for (const lang of codes) {
    describe(lang, () => {
      const block = blocks.get(lang) ?? new Map<string, string>();
      const absent = INTENTIONALLY_ABSENT[lang] ?? [];

      it('has every English key, or lists it as intentionally absent', () => {
        const missing = [...english.keys()].filter((k) => !block.has(k) && !absent.includes(k));
        expect(missing).toEqual([]);
      });

      it('does not list a key as absent that is present, or one English lacks', () => {
        expect(absent.filter((k) => block.has(k) || !english.has(k))).toEqual([]);
      });

      it('has no key the English source lacks', () => {
        expect([...block.keys()].filter((k) => !english.has(k))).toEqual([]);
      });

      it('has no cut-off, foreign-script, markup or placeholder-only value', () => {
        const bad = [...block].flatMap(([key, value]) => {
          const why = problemsWith(lang, value, english.get(key));
          return why.length > 0 ? [`${key} = ${JSON.stringify(value)}: ${why.join('; ')}`] : [];
        });
        expect(bad).toEqual([]);
      });

      it('is what translate() returns for every key it defines', () => {
        const generated = (GENERATED as Record<string, Record<string, string> | undefined>)[lang];
        for (const [key, value] of block) {
          expect(translate(key as TranslationKey, lang), key).toBe(generated?.[key] ?? value);
        }
      });
    });
  }
});
