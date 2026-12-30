import { groups, numberRole, NUMBER, logScale, type ChartDef } from './shared';

export const bubble: ChartDef = {
  spec: {
    id: 'bubble', name: 'Bubble chart', family: 'relationship', view: 'points',
    summary: 'A scatter plot with a third number shown as bubble size.',
    origin: { kind: 'standard', text: 'A common variation on the scatter plot.' },
    roles: [numberRole('x', 'Horizontal axis', 'The number that might explain the other.'), numberRole('y', 'Vertical axis', 'The number you want to understand.'), { role: 'size', label: 'Bubble size', accepts: NUMBER, required: true, description: 'A number that sets each bubble’s area, such as population.' }, groups('Colour', 'Colours the bubbles.', false)],
    options: [logScale('logX', 'horizontal'), logScale('logY', 'vertical')],
    supports: { aggregate: false, sort: false, limit: false, groupBy: true },
    guide: {
      howToRead: ['Position works as in a scatter plot. The bubble’s area is the third number, so compare areas, not widths.', 'Colour, if set, is the row’s group.'],
      goodFor: ['Showing up to four columns at once for a modest number of rows, such as countries.', 'Seeing whether the big players sit in a different place from the small ones.'],
      notGoodFor: ['Reading the size exactly. Areas are only good for rough comparison.', 'More than about 200 rows, where bubbles overlap. Filter first or use a scatter plot.'],
      recipes: [
        { goal: 'Make the classic wealth and health chart', how: 'Put income on the horizontal axis with a log scale, life expectancy on the vertical, population as size, and group by continent.' },
        { goal: 'Show one moment of data that repeats over years', how: 'Filter the year column to one year. Otherwise each country appears once per year.' },
        { goal: 'Reduce overlap', how: 'Filter to fewer rows, or turn on a log axis.' },
      ],
      interactions: ['Hover a bubble to see its row’s label and values.', 'When grouped, click a bubble or a name in the legend to keep only that group or exclude it.'],
    },
  },
  pair: true,
  recommend: ({ p, rows }) => {
    const three = p.amounts.slice(0, 3);
    if (three.length === 3) return [rows <= 250 ? 0.62 : 0.4, `You have three numbers (${three.map((c) => c.name).join(', ')}) for position and size.${rows > 250 ? ' With this many rows, filter first.' : ''}`];
    return p.numbers.length >= 3 ? [0.2, 'You have three number columns, but some are years or codes.'] : [0, 'Needs three number columns: two for position and one for size.'];
  },
};
