import { describe, expect, it } from 'vitest';
import { parseAmount, splitAmounts } from './amount';

describe('parseAmount', () => {
  it('plain numbers and decimals', () => {
    expect(parseAmount('1500')).toBe(1500);
    expect(parseAmount('12.50')).toBe(12.5);
    expect(parseAmount(' 250 ')).toBe(250);
    expect(parseAmount(42)).toBe(42);
  });
  it('grouping commas are not decimals: 1,500 and Indian 1,50,000', () => {
    expect(parseAmount('1,500')).toBe(1500);
    expect(parseAmount('1,50,000')).toBe(150000);
    expect(parseAmount('1,234,567')).toBe(1234567);
  });
  it('a comma decimal point from a European keyboard', () => {
    expect(parseAmount('12,50')).toBe(12.5);
    expect(parseAmount('0,5')).toBe(0.5);
  });
  it('whichever separator is last is the decimal point', () => {
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount('1.234,56')).toBe(1234.56);
  });
  it('ignores currency symbols and spaces; rubbish is 0', () => {
    expect(parseAmount('₹ 1,500.75')).toBe(1500.75);
    expect(parseAmount('abc')).toBe(0);
    expect(parseAmount('')).toBe(0);
    expect(parseAmount(undefined)).toBe(0);
    expect(parseAmount(NaN)).toBe(0);
  });
});

describe('splitAmounts', () => {
  it('parts add up to the total exactly', () => {
    const parts = splitAmounts(100, [1, 1, 1]);
    expect(parts).toEqual([33.34, 33.33, 33.33]);
    expect(Math.round(parts.reduce((a, b) => a + b, 0) * 100)).toBe(10000);
  });
  it('respects weights', () => {
    expect(splitAmounts(100, [2, 1])).toEqual([66.67, 33.33]);
    expect(splitAmounts(90, [1, 2])).toEqual([30, 60]);
  });
  it('a zero or empty weight list falls back to an even split / nothing', () => {
    expect(splitAmounts(10, [0, 0])).toEqual([5, 5]);
    expect(splitAmounts(10, [])).toEqual([]);
  });
  it('totals that are not whole cents round to the cent', () => {
    const parts = splitAmounts(10.005, [1, 1]);
    expect(Math.round(parts.reduce((a, b) => a + b, 0) * 100)).toBe(Math.round(10.005 * 100));
  });
  it('seven people, awkward total, always adds up', () => {
    for (const total of [99.99, 1234.56, 0.07, 1000]) {
      const parts = splitAmounts(total, [1, 1, 1, 1, 1, 1, 1]);
      expect(Math.round(parts.reduce((a, b) => a + b, 0) * 100)).toBe(Math.round(total * 100));
    }
  });
});
