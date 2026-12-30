import { roundChart } from './shared';

export const donut = roundChart({
  id: 'donut', name: 'Donut chart', aliases: ['doughnut'],
  origin: { kind: 'standard', text: 'A common variation on the pie chart.' },
  summary: 'A pie chart with a hole, showing how a whole splits into a few parts.',
  whole: 'The full ring is the total. The length of each arc is its share of it.',
}, 0.02);
