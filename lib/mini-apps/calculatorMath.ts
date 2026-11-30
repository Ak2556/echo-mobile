/**
 * Calculator rules that are easy to get subtly wrong, kept apart from the keypad so they can be tested.
 */

/**
 * What the % key makes of the number on the display. After "200 +" or "200 −", 10% means 10% of 200 (so the sum
 * that follows is 220, as on a phone's calculator); after × or ÷, or on its own, it is just ÷100.
 */
export function percentValue(stored: number | null, operator: string, current: number): number {
  if (stored !== null && (operator === '+' || operator === '−')) return (stored * current) / 100;
  return current / 100;
}

/** Trigonometry in degrees. tan(90°) is undefined: NaN (shown as Error), not 1.6e16. */
export function trig(action: 'sin' | 'cos' | 'tan', degrees: number): number {
  const rad = (degrees * Math.PI) / 180;
  if (action === 'tan') {
    const mod = ((degrees % 180) + 180) % 180;
    if (Math.abs(mod - 90) < 1e-9) return NaN;
    return Math.tan(rad);
  }
  return action === 'sin' ? Math.sin(rad) : Math.cos(rad);
}
