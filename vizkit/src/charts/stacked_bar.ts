import { measure, categories, groups, orientation, normalize, showValues, ALL, HOVER, PICK, SORT_CLICK, type ChartDef } from './shared';

export const stackedBar: ChartDef = {
  spec: {
    id: 'stacked_bar', name: 'Stacked bar chart', family: 'part-to-whole', view: 'series',
    summary: 'Shows each category’s total and the groups that make it up.',
    origin: { kind: 'standard', text: 'A common variation on the bar chart.' },
    roles: [categories('Categories', 'One stack for each value.'), measure('the segment length'), groups('Segments', 'One coloured segment in every stack for each value.', true)],
    options: [orientation, normalize, showValues(false)], supports: ALL,
    guide: {
      howToRead: ['The whole bar is the category’s total and each coloured segment is one group’s part of it.', 'Only the segment on the baseline and the total can be compared exactly. The others float, so judge them roughly.', 'As percent, every bar is the same length and only the shares are meaningful.'],
      goodFor: ['Showing totals and their make-up together.', 'Comparing shares between categories, with "Show as percent" on.'],
      notGoodFor: ['Comparing a middle segment precisely between bars. Use grouped bars.', 'Means, medians, minimums or maximums, because stacking adds values up and a sum of means is not meaningful. Use sum or count.'],
      recipes: [
        { goal: 'Compare the mix, ignoring size', how: 'Turn on "Show as percent".' },
        { goal: 'Find the biggest category', how: 'Turn "Show as percent" off and sort by value, largest first.' },
        { goal: 'Compare the groups themselves', how: 'Change to a grouped bar chart so every bar starts at zero.' },
      ],
      interactions: [HOVER, PICK, SORT_CLICK],
    },
  },
  unsplit: 'bar',
  bars: true,
  recommend: ({ twoGroups }) => twoGroups(0.62, 'Stacks show each total and what it is made of.'),
};
