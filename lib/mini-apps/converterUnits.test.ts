import { describe, expect, it } from 'vitest';
import { CATEGORIES, convertValue } from './converterUnits';

const cat = (name: string) => CATEGORIES.find(c => c.name === name)!;
const idx = (c: ReturnType<typeof cat>, label: string) => c.units.findIndex(u => u.label === label);
const conv = (name: string, from: string, to: string, v: number) => {
  const c = cat(name);
  return Number(convertValue(c, idx(c, from), idx(c, to), v));
};

describe('known conversions', () => {
  it('length', () => {
    expect(conv('Length', 'Mile', 'Kilometer', 1)).toBeCloseTo(1.609344, 6);
    expect(conv('Length', 'Inch', 'Centimeter', 1)).toBeCloseTo(2.54, 8);
    expect(conv('Length', 'Foot', 'Meter', 100)).toBeCloseTo(30.48, 8);
  });
  it('weight uses the exact pound', () => {
    expect(conv('Weight', 'Pound', 'Kilogram', 1)).toBeCloseTo(0.45359237, 8);
    expect(conv('Weight', 'Kilogram', 'Pound', 1)).toBeCloseTo(2.20462262, 7);
    expect(conv('Weight', 'Ounce', 'Gram', 1)).toBeCloseTo(28.349523125, 6);
  });
  it('temperature', () => {
    expect(conv('Temperature', '°Celsius', '°Fahrenheit', 100)).toBe(212);
    expect(conv('Temperature', '°Fahrenheit', '°Celsius', -40)).toBe(-40);
    expect(conv('Temperature', 'Kelvin', '°Celsius', 0)).toBe(-273.15);
  });
  it('volume, speed, data, pressure', () => {
    expect(conv('Volume', 'Gallon (US)', 'Liter', 1)).toBeCloseTo(3.785411784, 8);
    expect(conv('Speed', 'knot', 'km/h', 1)).toBeCloseTo(1.852, 6);
    expect(conv('Speed', 'mph', 'km/h', 60)).toBeCloseTo(96.56064, 5);
    expect(conv('Data', 'Gibibyte (GiB)', 'Megabyte', 1)).toBeCloseTo(1073.741824, 6);
    expect(conv('Data', 'Megabit', 'Byte', 8)).toBeCloseTo(1_000_000, 4);
    expect(conv('Pressure', 'PSI', 'Pascal', 1)).toBeCloseTo(6894.757293, 5);
    expect(conv('Area', 'acre', 'm²', 1)).toBeCloseTo(4046.8564224, 6);
  });
  it('every category round-trips through its base unit', () => {
    for (const c of CATEGORIES) {
      if (c.name === 'Temperature') continue;
      for (let i = 0; i < c.units.length; i++) {
        for (let j = 0; j < c.units.length; j++) {
          const there = Number(convertValue(c, i, j, 1000));
          const back = Number(convertValue(c, j, i, there));
          expect(Math.abs(back - 1000) / 1000, `${c.name} ${c.units[i].label} -> ${c.units[j].label}`).toBeLessThan(1e-8);
        }
      }
    }
  });
  it('shows ten significant figures, not eight decimals', () => {
    const t = cat('Time');
    expect(convertValue(t, idx(t, 'Millisecond'), idx(t, 'Week'), 1000)).toBe('0.000001653439153');
    expect(convertValue(cat('Length'), 0, 1, 0.3)).toBe('0.0003');
  });
  it('nothing to convert is a dash', () => {
    expect(convertValue(cat('Length'), 0, 1, NaN)).toBe('-');
  });
});
