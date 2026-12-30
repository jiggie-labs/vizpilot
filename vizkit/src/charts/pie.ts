import { roundChart } from './shared';

export const pie = roundChart({
  id: 'pie', name: 'Pie chart',
  origin: { kind: 'standard', text: 'A common chart type; William Playfair published what was likely the first, in 1801.', credits: [{ name: 'William Playfair', url: 'https://en.wikipedia.org/wiki/William_Playfair' }] },
  summary: 'Shows how a whole splits into a few parts.',
  whole: 'The full circle is the total. A slice’s angle is its share of it.',
}, 0);
