import { categories, numberRole, GROUPS, PICK_POINT, SORT_CLICK, spread, type ChartDef } from './shared';

export const strip: ChartDef = {
  spec: {
    id: 'strip', name: 'Strip plot', family: 'distribution', view: 'points',
    summary: 'Draws every row as a dot, lined up by group.',
    origin: { kind: 'standard', text: 'A common chart type.' },
    roles: [numberRole('y', 'Values', 'The number that sets each dot’s height.'), { ...categories('Groups', 'One column of dots for each value. Leave empty for a single one.', GROUPS), required: false }],
    options: [{ key: 'jitter', label: 'Spread dots sideways', kind: 'boolean', default: true, description: 'Moves dots left and right so they don’t hide each other. The sideways position means nothing.' }],
    supports: { aggregate: false, sort: true, limit: true, groupBy: true },
    guide: {
      howToRead: ['Each dot is one row and its height is the value. Dense clumps are common values.', 'Any sideways scatter within a group is only there to separate the dots.', 'Above 2,000 rows, an even sample is drawn.'],
      goodFor: ['Small groups, where every row matters.', 'Showing gaps, clusters and single outliers that a box plot hides.'],
      notGoodFor: ['Many thousands of rows, which blur together. Use a box plot or histogram.', 'Reading exact medians. Use a box plot.'],
      recipes: [
        { goal: 'Find who the outlier is', how: 'Hover the dot furthest from the others to see its label.' },
        { goal: 'Order groups by typical value', how: 'Sort by value. Groups are ordered by their median.' },
        { goal: 'Summarize the groups', how: 'Change to a box plot.' },
      ],
      interactions: ['Hover a dot to see its row’s label and value.', PICK_POINT, SORT_CLICK],
    },
  },
  lanes: true,
  recommend: spread((_, rows) => (rows <= 500 ? 0.56 : 0.35)),
};
