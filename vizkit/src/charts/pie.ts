import { roundChart } from './shared';

export const pie = roundChart({
  id: 'pie', name: 'Pie chart',
  summary: 'Shows how a whole splits into a few parts.',
  whole: 'The full circle is the total. A slice’s angle is its share of it.',
}, 0);
