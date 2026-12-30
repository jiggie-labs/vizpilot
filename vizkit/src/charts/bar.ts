import { measure, categories, orientation, showValues, ALL, HOVER, PICK, SORT_CLICK, oneCategory, type ChartDef } from './shared';

export const bar: ChartDef = {
  spec: {
    id: 'bar', name: 'Bar chart', family: 'comparison', view: 'series',
    summary: 'Compares one number across categories, one bar each.',
    origin: { kind: 'standard', text: 'A common chart type, used by William Playfair in 1786.', credits: [{ name: 'William Playfair', url: 'https://en.wikipedia.org/wiki/William_Playfair' }] },
    roles: [categories('Categories', 'One bar for each value.'), measure('the bar length')],
    options: [orientation, showValues(false)], supports: ALL,
    guide: {
      howToRead: [
        'Each bar is one value of the category column. Its length is the measure, starting from zero, so a bar twice as long means twice as much.',
        'With no measure, the length is the number of rows.',
      ],
      goodFor: ['Ranking categories from most to least.', 'Comparing sizes precisely: people judge lengths along a shared baseline better than angles or areas.'],
      notGoodFor: ['Showing how values spread within a category, because each bar is a single summary number. Use a box plot or strip plot.', 'Long time series, where a line shows the shape better.'],
      recipes: [
        { goal: 'Find the top 10', how: 'Sort by value, largest first, then set the limit to 10.' },
        { goal: 'See how common each value is', how: 'Clear the measure so the bars count rows.' },
        { goal: 'Compare a typical value rather than a total', how: 'Set the aggregate to mean or median. Median is safer when a few rows are extreme.' },
        { goal: 'Split each bar by a second column', how: 'Group by that column. The chart becomes a grouped bar chart.' },
        { goal: 'Fit long names', how: 'Set the direction to horizontal.' },
      ],
      interactions: [HOVER, PICK, SORT_CLICK],
    },
  },
  aliases: ['column'],
  split: 'grouped_bar',
  bars: true,
  recommend: oneCategory(0.8),
};
