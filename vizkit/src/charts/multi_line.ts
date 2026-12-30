import { measure, groups, axis, curve, showPoints, splitTrend, type ChartDef } from './shared';

export const multiLine: ChartDef = {
  spec: {
    id: 'multi_line', name: 'Multi-line chart', family: 'trend', view: 'series',
    summary: 'Compares trends between groups, one line each.',
    origin: { kind: 'standard', text: 'A common chart type: a line chart with a line for each group.' },
    roles: [axis('Time or order'), measure('the height of the lines'), groups('Lines', 'One coloured line for each value.', true)],
    options: [curve, showPoints], supports: { aggregate: true, sort: true, limit: false, groupBy: true },
    guide: {
      howToRead: ['Each colour is one group. Compare heights at the same horizontal position, and slopes for the speed of change.', 'Lines that cross have swapped rank. Lines drawing apart mean a widening gap.', 'A gap or short line means the group has no rows there.'],
      goodFor: ['Seeing which groups rise, fall, meet or part.', 'About 2 to 8 lines.'],
      notGoodFor: ['Dozens of lines, which tangle. Filter to a few or use a heatmap.', 'Adding groups up to a total. Use a stacked area chart.'],
      recipes: [
        { goal: 'Focus on a few groups', how: 'Add an "in" filter on the group column with the values you want.' },
        { goal: 'See every group when there are many', how: 'Change to a heatmap, where each group gets a row.' },
        { goal: 'See the overall trend', how: 'Clear the group column to go back to one line.' },
      ],
      interactions: ['Hover to see each group’s value at that point.', 'Click a name in the legend to keep only that group or exclude it.'],
    },
  },
  aliases: ['multiline'],
  trend: true,
  unsplit: 'line',
  recommend: splitTrend('lines', 0.94, 0.12),
};
