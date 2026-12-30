import { categories, numberRole, GROUPS, PICK_POINT, SORT_CLICK, spread, type ChartDef } from './shared';

export const box: ChartDef = {
  spec: {
    id: 'box', name: 'Box plot', family: 'distribution', view: 'boxes',
    summary: 'Compares the spread of a number between groups using quartiles.',
    origin: { kind: 'standard', text: 'A common chart type, introduced by the statistician John Tukey around 1970.', credits: [{ name: 'John Tukey', url: 'https://en.wikipedia.org/wiki/Box_plot' }] },
    roles: [numberRole('y', 'Values', 'The number whose spread is shown.'), { ...categories('Groups', 'One box for each value. Leave empty for a single box.', GROUPS), required: false }],
    options: [{ key: 'showOutliers', label: 'Show outliers', kind: 'boolean', default: true, description: 'Draws values far from the box as dots.' }],
    supports: { aggregate: false, sort: true, limit: true, groupBy: true },
    guide: {
      howToRead: ['The line inside the box is the median: half the rows are above it and half below.', 'The box holds the middle half of the rows, from the first to the third quartile. A tall box means varied values.', 'Whiskers reach the furthest values within 1.5 box heights of the box. Dots beyond them are outliers.'],
      goodFor: ['Comparing typical values and spread between several groups at once.', 'Spotting outliers.'],
      notGoodFor: ['Groups with only a few rows, where quartiles mean little. Use a strip plot.', 'Showing two humps, which a box hides. Use a histogram.'],
      recipes: [
        { goal: 'Rank groups by typical value', how: 'Sort by value. Boxes are ordered by their median.' },
        { goal: 'Judge whether two groups really differ', how: 'Compare the boxes. If they barely overlap, the difference is large next to the usual spread. This is a visual guide, not a statistical test.' },
        { goal: 'See the rows behind a box', how: 'Change to a strip plot. Your columns carry over.' },
      ],
      interactions: ['Hover a box to see its median, quartiles and row count.', PICK_POINT, SORT_CLICK],
    },
  },
  aliases: ['boxplot'],
  recommend: spread((each) => (each >= 5 ? 0.66 : 0.25)),
};
