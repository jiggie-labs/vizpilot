import { normalize, measure, categories, groups, GROUPS, ALL, type ChartDef } from './shared';

export const radar: ChartDef = {
  spec: {
    id: 'radar', name: 'Radar chart', family: 'comparison', view: 'series',
    summary: 'Values on spokes around a centre, joined into a shape.',
    origin: { kind: 'standard', text: 'A common chart type; Georg von Mayr used an early form, the star plot, in 1877.', credits: [{ name: 'Georg von Mayr', url: 'https://en.wikipedia.org/wiki/Radar_chart' }] },
    roles: [categories('Spokes', 'One spoke for each value. Best with 3 to 10.', GROUPS), measure('the distance from the centre'), groups('Shapes', 'One coloured outline for each value.', false)],
    options: [{ ...normalize, description: 'Turns each shape’s values into shares of that shape’s total, so groups of different sizes can be compared.' }], supports: ALL,
    guide: {
      howToRead: ['Each spoke is one category. Distance from the centre is the value, on the same scale for every spoke.', 'Compare distances along the spokes. The enclosed area depends on the order of the spokes, so it isn’t a quantity.'],
      goodFor: ['Comparing the profile of 2 or 3 groups over 3 to 10 categories.', 'Categories that go round in a circle, such as months or compass directions.'],
      notGoodFor: ['Precise comparison. Bars are nearly always easier to read.', 'More than 3 or 4 shapes, which cover each other.'],
      recipes: [
        { goal: 'Compare two groups’ profiles', how: 'Group by a column and filter it to the two values.' },
        { goal: 'Compare groups of very different sizes', how: 'Turn on "Show as percent", so each shape shows its own mix.' },
        { goal: 'Show a yearly cycle', how: 'Put month on the spokes and sort by label, ascending. Months keep calendar order.' },
        { goal: 'Read the values precisely', how: 'Change to a grouped bar chart. Your columns carry over.' },
      ],
      interactions: ['Hover a point to see its value.', 'Click a point or a legend entry to keep only it or exclude it. This adds a filter.'],
    },
  },
  aliases: ['spider'],
  labelOrder: true,
  limitAt: [12, 8],
  noAxes: true,
  sharesByGroup: true,
  recommend: ({ g, noGroup }) => {
    if (!g) return [0, noGroup];
    return g.distinct >= 3 && g.distinct <= 10 ? [0.3, `${g.name} has ${g.distinct} values, which fit around a circle, but bars are usually easier to read.`] : [0.1, `${g.name} has ${g.distinct} values. A radar chart reads best with 3 to 10.`];
  },
};
