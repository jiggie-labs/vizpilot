import { groups, numberRole, logScale, type ChartDef } from './shared';

export const scatter: ChartDef = {
  spec: {
    id: 'scatter', name: 'Scatter plot', family: 'relationship', view: 'points',
    summary: 'Shows whether two numbers move together, one dot per row.',
    origin: { kind: 'standard', text: 'A common chart type; the first is often attributed to John Herschel, in 1833.', credits: [{ name: 'John Herschel', url: 'https://en.wikipedia.org/wiki/Scatter_plot' }] },
    roles: [numberRole('x', 'Horizontal axis', 'The number that might explain the other.'), numberRole('y', 'Vertical axis', 'The number you want to understand.'), groups('Colour', 'Colours the dots.', false)],
    options: [{ key: 'trend', label: 'Show trend line', kind: 'boolean', default: false, description: 'Draws the straight line that fits the dots best.' }, logScale('logX', 'horizontal'), logScale('logY', 'vertical')],
    supports: { aggregate: false, sort: false, limit: false, groupBy: true },
    guide: {
      howToRead: ['Each dot is one row, placed by its two numbers.', 'Dots rising to the right mean the numbers grow together. Falling means one shrinks as the other grows. A round cloud means no straight-line link.', 'The correlation (r) runs from -1 to 1. Near 0 there is no straight-line link, though there may be a curved one.'],
      goodFor: ['Finding relationships, clusters and rows that break the pattern.'],
      notGoodFor: ['Proving that one thing causes the other. Something else may drive both.', 'Category columns, or numbers with only a few distinct values, where dots pile up. Use a box plot.'],
      recipes: [
        { goal: 'Check whether a relationship holds inside each group', how: 'Group by a category column and look at each colour alone. A trend can vanish or flip within groups.' },
        { goal: 'Spread out dots crammed in a corner', how: 'Turn on the log axis for the number with a few huge values.' },
        { goal: 'Bring in a third number', how: 'Change to a bubble chart and set the size.' },
        { goal: 'See the overall direction', how: 'Turn on the trend line.' },
      ],
      interactions: ['Hover a dot to see its row’s label and values.', 'When grouped, click a dot or a name in the legend to keep only that group or exclude it.'],
    },
  },
  aliases: ['scatterplot'],
  pair: true,
  recommend: ({ p, n }) => {
    const [a, b] = p.amounts;
    if (a && b) return [0.78, `You have at least two numbers (${a.name} and ${b.name}) to compare row by row.`];
    return p.numbers.length >= 2 ? [0.3, `You have two number columns (${p.numbers[0]!.name} and ${p.numbers[1]!.name}), but one is a year or a code.`] : [0, `Needs two number columns${n ? `, and there is only ${n.name}` : ''}.`];
  },
};
