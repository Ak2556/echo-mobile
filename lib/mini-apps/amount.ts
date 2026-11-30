/**
 * Reading and splitting money typed into a text field.
 *
 * `parseFloat("1,500")` is 1 and `parseFloat("12,50")` is 12, and on an iPhone set to a comma-decimal region
 * the decimal pad types "12,50". Both used to be saved as the wrong amount.
 */

/**
 * The number in a typed amount, or 0. Accepts "1500", "1,500", "1,50,000" (Indian grouping), "12.50", "12,50"
 * (comma as the decimal point) and "1.234,56" / "1,234.56" (whichever separator comes last is the decimal point).
 */
export function parseAmount(input: string | number | undefined | null): number {
  if (typeof input === 'number') return Number.isFinite(input) ? input : 0;
  const raw = String(input ?? '').replace(/[\s ₹$€£¥]/g, '');
  if (!raw) return 0;
  const lastDot = raw.lastIndexOf('.');
  const lastComma = raw.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: the later one is the decimal point, the other groups thousands.
    normalized = lastDot > lastComma ? raw.replace(/,/g, '') : raw.replace(/\./g, '').replace(',', '.');
  } else if (lastComma >= 0) {
    const commas = (raw.match(/,/g) ?? []).length;
    const digitsAfter = raw.length - lastComma - 1;
    // "12,50" or "0,5": one comma with 1 or 2 digits after is a decimal point. "1,500" and "1,50,000" are grouping.
    normalized = commas === 1 && digitsAfter > 0 && digitsAfter <= 2 && lastComma > 0 ? raw.replace(',', '.') : raw.replace(/,/g, '');
  } else {
    normalized = raw;
  }
  const n = parseFloat(normalized);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Splits `total` between `weights` in whole cents so the parts add up to the total exactly (100 between three is
 * 33.34, 33.33, 33.33, not 33.33 three times). The leftover cents go to the largest fractional parts, earliest first.
 */
export function splitAmounts(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const cents = Math.round(total * 100);
  const sum = weights.reduce((s, w) => s + Math.max(0, w), 0);
  const ws = sum > 0 ? weights.map(w => Math.max(0, w)) : weights.map(() => 1);
  const wsum = ws.reduce((s, w) => s + w, 0);
  const exact = ws.map(w => (cents * w) / wsum);
  const floors = exact.map(Math.floor);
  let left = cents - floors.reduce((s, f) => s + f, 0);
  const order = exact.map((e, i) => ({ i, frac: e - Math.floor(e) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return floors.map(c => c / 100);
}
