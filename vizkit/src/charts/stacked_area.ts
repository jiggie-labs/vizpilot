import { measure, groups, axis, normalize, curve, splitTrend, type ChartDef } from './shared';

export const stackedArea: ChartDef = {
  spec: {
    id: 'stacked_area', name: 'Stacked area chart', family: 'part-to-whole', view: 'series',
    summary: 'Shows a total over time and the groups that make it up.',
    origin: { kind: 'standard', text: 'A common variation on the area chart.' },
    roles: [axis('Time or order'), measure('the thickness of each band'), groups('Bands', 'One coloured band for each value.', true)],
    options: [curve, normalize], supports: { aggregate: true, sort: true, limit: false, groupBy: true },
    guide: {
      howToRead: ['A band’s thickness at any point is that group’s value. The top edge of the stack is the total.', 'Only the bottom band has a flat base. A higher band can look like it is rising only because the ones below it are.', 'As percent, thickness is the share of the total at that moment.'],
      goodFor: ['Showing a total growing or shrinking and which groups drive it.', 'Showing shares shifting over time, with "Show as percent" on.'],
      notGoodFor: ['Reading one middle group’s trend exactly. Use a multi-line chart.', 'Means, rates or percentages, because the bands are added together. Use sum or count.'],
      recipes: [
        { goal: 'See how the mix changes', how: 'Turn on "Show as percent".' },
        { goal: 'Check one group’s own trend', how: 'Filter to that group, or change to a multi-line chart.' },
        { goal: 'Reduce clutter', how: 'Filter the band column to the groups that matter.' },
      ],
      interactions: ['Hover to see each group’s value at that point.', 'Click a name in the legend to keep only that group or exclude it.'],
    },
  },
  trend: true,
  unsplit: 'area',
  bands: true,
  recommend: splitTrend('bands', 0.6, 0.1),
};
