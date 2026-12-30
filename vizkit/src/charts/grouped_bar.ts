import { measure, categories, groups, orientation, showValues, ALL, HOVER, PICK, SORT_CLICK, type ChartDef } from './shared';

export const groupedBar: ChartDef = {
  spec: {
    id: 'grouped_bar', name: 'Grouped bar chart', family: 'comparison', view: 'series',
    summary: 'Compares a number across two category columns, with bars side by side.',
    origin: { kind: 'standard', text: 'A common variation on the bar chart.' },
    roles: [categories('Categories', 'One cluster of bars for each value.'), measure('the bar length'), groups('Groups', 'One coloured bar in every cluster for each value.', true)],
    options: [orientation, showValues(false)], supports: ALL,
    guide: {
      howToRead: ['Each cluster is one category, and each colour within it is one group.', 'All bars start at zero, so any two can be compared by length. A missing bar means there were no rows.'],
      goodFor: ['Comparing groups inside each category, such as men and women within each species.', 'Small tables: up to about 4 groups and 10 categories.'],
      notGoodFor: ['Many groups, which turn into a comb of thin bars. Use a heatmap.', 'Seeing category totals. Use stacked bars.'],
      recipes: [
        { goal: 'Compare groups within a category', how: 'Read across one cluster. The colours keep the same order everywhere.' },
        { goal: 'Compare one group across categories instead', how: 'Swap the two columns: put the current group column on Categories, and the chart exchanges them.' },
        { goal: 'Show totals as well as parts', how: 'Change to a stacked bar chart. Your columns carry over.' },
        { goal: 'Go back to one bar per category', how: 'Clear the group column.' },
      ],
      interactions: [HOVER, PICK, SORT_CLICK],
    },
  },
  unsplit: 'bar',
  bars: true,
  recommend: ({ twoGroups }) => twoGroups(0.65, 'Side-by-side bars compare one inside the other.'),
};
