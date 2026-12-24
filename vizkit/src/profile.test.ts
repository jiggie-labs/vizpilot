import { describe, expect, it } from 'vitest';
import { countries, load } from './fixtures';
import { coerceRows, prepareDataset, profileDataset } from './index';

const typeOf = (values: unknown[]) => profileDataset(values.map((v) => ({ v }))).columns[0]!.type;

describe('type inference', () => {
  it('reads numbers with separators, currency and percent signs', () => {
    expect(typeOf(['1,234', '5', '-2.5', '1e3'])).toBe('number');
    expect(typeOf(['$1,200', '$3'])).toBe('number');
    expect(typeOf(['12%', '3.5%'])).toBe('number');
  });
  it('allows 5% of values that are not numbers, but no more', () => {
    const nums = Array.from({ length: 95 }, (_, i) => String(i));
    expect(typeOf([...nums, 'a', 'b', 'c', 'd', 'e'])).toBe('number');
    expect(typeOf([...nums, 'a', 'b', 'c', 'd', 'e', 'f'])).not.toBe('number');
  });
  it('keeps codes with leading zeros as text, and years as numbers', () => {
    expect(typeOf(['02139', '10001', '94110'])).toBe('category');
    expect(typeOf(['1999', '2004'])).toBe('number');
  });
  it('reads common date formats', () => {
    for (const dates of [['2020-01-31', '2021-02-01'], ['1/31/2020', '2/1/2021'], ['31/01/2020', '01/02/2021'], ['Jan 5, 2020', 'March 7, 2021'], ['2020-01', '2020-02'], ['2020-01-01T10:00:00Z']]) {
      expect(typeOf(dates), dates.join()).toBe('date');
    }
  });
  it('settles day-first dates for the whole column', () => {
    const { rows } = load([{ d: '31/01/2020' }, { d: '02/03/2020' }]);
    expect(rows.map((r) => r.d)).toEqual(['2020-01-31', '2020-03-02']);
  });
  it('tells booleans, categories and text apart', () => {
    expect(typeOf(['yes', 'no', 'Yes'])).toBe('boolean');
    expect(typeOf(['a', 'b', 'a'])).toBe('category');
    expect(typeOf(Array.from({ length: 51 }, (_, i) => `x${i}`))).toBe('text');
  });
});

describe('profile and coercion', () => {
  it('gives summary statistics like R', () => {
    const c = profileDataset([1, 2, 3, 4].map((v) => ({ v }))).columns[0]!;
    expect(c.numeric).toMatchObject({ min: 1, q1: 1.75, median: 2.5, mean: 2.5, q3: 3.25, max: 4 });
    expect(c.numeric!.sd).toBeCloseTo(1.291, 3);
  });
  it('counts missing values and lists the most common', () => {
    const c = profileDataset([{ v: 'b' }, { v: 'a' }, { v: '' }, { v: 'b' }, { v: null }]).columns[0]!;
    expect(c).toMatchObject({ count: 3, missing: 2, distinct: 2, top: [{ value: 'b', count: 2 }, { value: 'a', count: 1 }] });
  });
  it('turns text cells into typed ones without changing the input', () => {
    const raw = [{ n: '1,200', b: 'no', t: ' x ' }, { n: 'NA', b: '', t: 'NA' }];
    const copy = structuredClone(raw);
    expect(coerceRows(raw, profileDataset(raw))).toEqual([{ n: 1200, b: false, t: 'x' }, { n: null, b: null, t: 'NA' }]);
    expect(raw).toEqual(copy);
  });
  it('can be run again on coerced rows', () => {
    expect(coerceRows(countries.rows, countries.profile)).toEqual(countries.rows);
  });
  it('copes with an empty dataset', () => {
    expect(profileDataset([], ['a'])).toEqual({ rowCount: 0, columns: [{ name: 'a', type: 'category', count: 0, missing: 0, distinct: 0, sample: [] }] });
  });
});

it('types a large file in one pass exactly as in two', () => {
  const raw = [
    { n: '1,234', d: '13/02/2020', b: 'yes', c: ' x ', e: '' },
    { n: 'NA', d: '01/03/2020', b: 'no', c: 'NA', e: '' },
    { n: '7', d: '', b: '', c: null as unknown as string, e: '' },
  ];
  const columns = ['n', 'd', 'b', 'c', 'e'];
  const profile = profileDataset(raw, columns);
  expect(prepareDataset(raw, columns)).toEqual({ profile, rows: coerceRows(raw, profile) });
});
