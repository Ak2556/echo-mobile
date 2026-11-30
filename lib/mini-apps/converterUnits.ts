/**
 * The units the converter offers, each as a factor to the category's base unit (metre, kilogram, litre, ...),
 * with the exact definitions: a pound is 0.45359237 kg, a US gallon 3.785411784 L, a knot 1852 m per hour.
 * They were rounded to six figures, which drifts on large values.
 */
export interface Unit { label: string; toBase: number }
export interface Category { name: string; marker: string; units: Unit[] }

export const CATEGORIES: Category[] = [
  { name: 'Length', marker: 'L', units: [
    { label: 'Meter', toBase: 1 }, { label: 'Kilometer', toBase: 1000 }, { label: 'Mile', toBase: 1609.344 },
    { label: 'Foot', toBase: 0.3048 }, { label: 'Inch', toBase: 0.0254 }, { label: 'Centimeter', toBase: 0.01 },
    { label: 'Yard', toBase: 0.9144 }, { label: 'Millimeter', toBase: 0.001 },
  ]},
  { name: 'Weight', marker: 'W', units: [
    { label: 'Kilogram', toBase: 1 }, { label: 'Gram', toBase: 0.001 }, { label: 'Pound', toBase: 0.45359237 },
    { label: 'Ounce', toBase: 0.028349523125 }, { label: 'Ton', toBase: 1000 }, { label: 'Stone', toBase: 6.35029318 },
  ]},
  { name: 'Temperature', marker: 'T', units: [
    { label: '°Celsius', toBase: 1 }, { label: '°Fahrenheit', toBase: 1 }, { label: 'Kelvin', toBase: 1 },
  ]},
  { name: 'Volume', marker: 'V', units: [
    { label: 'Liter', toBase: 1 }, { label: 'Milliliter', toBase: 0.001 }, { label: 'Gallon (US)', toBase: 3.785411784 },
    { label: 'Cup', toBase: 0.2365882365 }, { label: 'Fluid oz', toBase: 0.0295735295625 }, { label: 'Cubic m', toBase: 1000 },
  ]},
  { name: 'Speed', marker: 'S', units: [
    { label: 'm/s', toBase: 1 }, { label: 'km/h', toBase: 1000 / 3600 }, { label: 'mph', toBase: 0.44704 },
    { label: 'knot', toBase: 1852 / 3600 }, { label: 'ft/s', toBase: 0.3048 },
  ]},
  { name: 'Area', marker: 'A', units: [
    { label: 'm²', toBase: 1 }, { label: 'km²', toBase: 1e6 }, { label: 'acre', toBase: 4046.8564224 },
    { label: 'hectare', toBase: 10000 }, { label: 'ft²', toBase: 0.09290304 },
  ]},
  { name: 'Time', marker: 'Ti', units: [
    { label: 'Second', toBase: 1 }, { label: 'Minute', toBase: 60 }, { label: 'Hour', toBase: 3600 },
    { label: 'Day', toBase: 86400 }, { label: 'Week', toBase: 604800 }, { label: 'Month (30d)', toBase: 2592000 },
    { label: 'Year', toBase: 31536000 }, { label: 'Millisecond', toBase: 0.001 },
  ]},
  { name: 'Data', marker: 'D', units: [
    { label: 'Megabyte', toBase: 1 }, { label: 'Kilobyte', toBase: 0.001 }, { label: 'Gigabyte', toBase: 1000 },
    { label: 'Terabyte', toBase: 1e6 }, { label: 'Byte', toBase: 1e-6 }, { label: 'Mebibyte (MiB)', toBase: 1.048576 },
    { label: 'Gibibyte (GiB)', toBase: 1073.741824 }, { label: 'Megabit', toBase: 0.125 },
  ]},
  { name: 'Energy', marker: 'E', units: [
    { label: 'Joule', toBase: 1 }, { label: 'Kilojoule', toBase: 1000 }, { label: 'Calorie', toBase: 4.184 },
    { label: 'kcal', toBase: 4184 }, { label: 'Watt-hour', toBase: 3600 }, { label: 'kWh', toBase: 3.6e6 },
  ]},
  { name: 'Pressure', marker: 'P', units: [
    { label: 'Pascal', toBase: 1 }, { label: 'kPa', toBase: 1000 }, { label: 'Bar', toBase: 100000 },
    { label: 'PSI', toBase: 6894.757293168 }, { label: 'Atmosphere', toBase: 101325 }, { label: 'mmHg', toBase: 133.322387415 },
  ]},
];

export function convertTemp(val: number, from: string, to: string): number {
  const c = from === '°Fahrenheit' ? (val - 32) * 5 / 9 : from === 'Kelvin' ? val - 273.15 : val;
  return to === '°Celsius' ? c : to === '°Fahrenheit' ? c * 9 / 5 + 32 : c + 273.15;
}


/**
 * The converted value as the text shown: ten significant figures, trailing zeros dropped. Eight decimal places
 * (the old rule) turned 1000 ms into 0.00000165 weeks, two figures of precision.
 */
function shown(n: number): string {
  return String(+n.toPrecision(10));
}

/** "-" when there is nothing to convert. */
export function convertValue(cat: Category, fromIdx: number, toIdx: number, value: number): string {
  if (!Number.isFinite(value)) return '-';
  if (cat.name === 'Temperature') return shown(convertTemp(value, cat.units[fromIdx].label, cat.units[toIdx].label));
  return shown(value * cat.units[fromIdx].toBase / cat.units[toIdx].toBase);
}
