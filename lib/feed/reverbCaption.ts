/**
 * The lines of a Reverb caption worth showing: blank lines, and lines that are only dots or other
 * punctuation (people stack "." and "...." to push hashtags out of sight on other apps), are dropped, and
 * the rest are trimmed. What is left is the caption as it was meant to read.
 */
export function captionLines(raw: string | undefined | null): string[] {
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0 && /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(line));
}
