/** What a column's name and values say about it. Private. */
import type { ColumnProfile } from './types';

/** Years: numbers that name a point in time, so they are never added up or written with a comma. */
export const isYear = (c: ColumnProfile): boolean =>
  !!c.numeric && c.numeric.min > -5000 && c.numeric.max >= 1000 && c.numeric.max <= 2200 && /\b(year|yr)\b/i.test(c.name);

const RATE = /\b(rate|ratio|percent|percentage|percentile|share|average|avg|mean|median|score|rating|index|age|expectancy|temperature|temp|length|width|height|depth|weight|mass|speed|wind|density|price|wage|latitude|longitude|lat|lon|lng|per)\b|%/i;
/** Whether adding up the column's values means something: populations yes, ages and rates no. A guess from the name. */
export const isSummable = (c: ColumnProfile): boolean => c.type === 'number' && !RATE.test(c.name) && !isYear(c);

export const isTime = (c: ColumnProfile): boolean => c.type === 'date' || isYear(c);
/** A date, or a plain "Year", rather than a fact about each row such as "Independence Year". */
export const isTimeline = (c: ColumnProfile): boolean => c.distinct >= 5 && (c.type === 'date' || /^\s*(year|yr)\s*$/i.test(c.name));

/** Time columns as a line or area axis wants them: dates first, then year numbers. */
export const trendTimes = (times: ColumnProfile[]): ColumnProfile[] =>
  [...times].sort((a, b) => Number(b.type === 'date') - Number(a.type === 'date') || Number(isTimeline(b)) - Number(isTimeline(a)));
