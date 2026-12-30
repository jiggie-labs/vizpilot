import { groups, numberRole, type ChartDef } from './shared';

export const histogram: ChartDef = {
  spec: {
    id: 'histogram', name: 'Histogram', family: 'distribution', view: 'bins',
    summary: 'Shows how the values of one number column are spread.',
    origin: { kind: 'standard', text: 'A common chart type, named by the statistician Karl Pearson.', credits: [{ name: 'Karl Pearson', url: 'https://en.wikipedia.org/wiki/Histogram' }] },
    roles: [numberRole('x', 'Values', 'The number to cut into ranges.'), groups('Groups', 'Splits each bar by colour.', false)],
    options: [{ key: 'bins', label: 'Number of bars', kind: 'number', min: 3, max: 100, default: 20, description: 'About how many ranges to cut the values into. Edges are rounded, so the exact number can differ.' }],
    supports: { aggregate: false, sort: false, limit: false, groupBy: true },
    guide: {
      howToRead: ['The horizontal axis is cut into equal ranges. Each bar’s height is how many rows fall in that range.', 'One hump means a typical value, two humps often mean two mixed groups, and a long tail means a few extreme values.', 'A value on an edge counts in the bar to its right.'],
      goodFor: ['Seeing the shape of a number: typical values, spread, skew, gaps and outliers.', 'Checking data before choosing between mean and median.'],
      notGoodFor: ['Comparing many groups. Use a box plot.', 'Category columns. Use a bar chart that counts rows.'],
      recipes: [
        { goal: 'See more detail', how: 'Raise the number of bars. Lower it if the shape looks noisy.' },
        { goal: 'Find out whether two humps are two groups', how: 'Group by a category column and see if each colour has its own hump.' },
        { goal: 'Look past extreme values', how: 'Add a filter such as "less than" on the same column.' },
      ],
      interactions: ['Hover a bar to see its range and row count.', 'When grouped, click a colour to keep only that group or exclude it.'],
    },
  },
  recommend: ({ n, amount }) =>
    n ? [amount ? 0.68 : 0.3, `You have a number column (${n.name}) whose spread you can look at.`] : [0, 'Needs a number column.'],
};
