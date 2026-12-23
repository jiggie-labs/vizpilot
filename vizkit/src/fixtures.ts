/** Small datasets for the tests. */
import { coerceRows, profileDataset, type Row } from './index';

export function load(raw: Record<string, unknown>[]) {
  const profile = profileDataset(raw);
  return { profile, rows: coerceRows(raw, profile) as Row[] };
}

const PLACES: [string, string, string, number, number, number][] = [
  ['Japan', 'Asia', 'Eastern Asia', 125, 84, 4200], ['China', 'Asia', 'Eastern Asia', 1410, 78, 17900], ['India', 'Asia', 'Southern Asia', 1430, 70, 3500],
  ['France', 'Europe', 'Western Europe', 68, 83, 2900], ['Germany', 'Europe', 'Western Europe', 84, 81, 4400], ['Spain', 'Europe', 'Southern Europe', 48, 83, 1500], ['Italy', 'Europe', 'Southern Europe', 59, 83, 2100],
  ['Kenya', 'Africa', 'Eastern Africa', 55, 61, 110], ['Nigeria', 'Africa', 'Western Africa', 224, 53, 360],
  ['Brazil', 'South America', 'South America', 216, 73, 2100],
];
/** Text cells, as a CSV parser gives them. */
export const countries = load(PLACES.map(([Country, Continent, Region, Population, Life, GDP]) => ({
  Country, Continent, Region, Population: String(Population), 'Life Expectancy': String(Life), GDP: GDP.toLocaleString('en-US'), Island: Country === 'Japan' ? 'yes' : 'no',
})));

/** Two shops over 24 months. */
export const sales = load(Array.from({ length: 48 }, (_, i) => {
  const month = i % 24;
  return { Date: `${2020 + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-01`, Shop: i < 24 ? 'North' : 'South', Revenue: 100 + month * (i < 24 ? 10 : 1) };
}));

/** Many rows and many values, to reach the caps. */
export const big = load(Array.from({ length: 6000 }, (_, i) => ({
  Name: `n${i}`, Code: `c${i % 290}`, Team: `t${i % 45}`, Kind: `k${i % 7}`, A: (i * 37) % 1000, B: ((i * 37) % 1000) * 2 + (i % 5),
  Day: new Date(Date.UTC(2015, 0, 1 + (i % 1500))).toISOString().slice(0, 10),
})));
