import { describe, expect, it } from 'vitest';
import { percentValue, trig } from './calculatorMath';

describe('percentValue', () => {
  it('after + or −, a percentage of the number before', () => {
    expect(percentValue(200, '+', 10)).toBe(20);
    expect(percentValue(200, '−', 25)).toBe(50);
    expect(200 + percentValue(200, '+', 10)).toBe(220);
  });
  it('after × or ÷, or alone, divide by 100', () => {
    expect(percentValue(200, '×', 10)).toBe(0.1);
    expect(percentValue(200, '÷', 50)).toBe(0.5);
    expect(percentValue(null, '', 50)).toBe(0.5);
  });
});

describe('trig in degrees', () => {
  it('known angles', () => {
    expect(trig('sin', 30)).toBeCloseTo(0.5, 12);
    expect(trig('cos', 60)).toBeCloseTo(0.5, 12);
    expect(trig('tan', 45)).toBeCloseTo(1, 12);
  });
  it('tan is undefined at 90, 270 and -90 degrees', () => {
    expect(trig('tan', 90)).toBeNaN();
    expect(trig('tan', 270)).toBeNaN();
    expect(trig('tan', -90)).toBeNaN();
    expect(trig('tan', 89)).toBeGreaterThan(50);
  });
});
