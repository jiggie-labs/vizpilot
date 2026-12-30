import { measure, categories, groups, showValues, ALL, type ChartDef } from './shared';

export const heatmap: ChartDef = {
  spec: {
    id: 'heatmap', name: 'Heatmap', family: 'relationship', view: 'series',
    summary: 'A grid of two columns, with colour strength showing a number.',
    origin: { kind: 'standard', text: 'A common chart type; Toussaint Loua drew an early one, a shaded table about the districts of Paris, in 1873.', credits: [{ name: 'Toussaint Loua', url: 'https://en.wikipedia.org/wiki/Heat_map' }] },
    roles: [categories('Columns', 'One column of cells for each value.'), measure('the colour strength'), groups('Rows', 'One row of cells for each value.', true)],
    options: [showValues(false)], supports: ALL,
    guide: {
      howToRead: ['Each cell is one combination of the column and row values. Stronger colour means a larger number.', 'An empty cell means no rows have that combination, which is not the same as zero.', 'Look for strong rows, strong columns and blocks of similar colour.'],
      goodFor: ['Finding patterns in a table too big to read as numbers.', 'Many groups over time, where lines would tangle.', 'Seeing which combinations of two columns are common, rare or absent.'],
      notGoodFor: ['Reading exact values, since shades are hard to tell apart. Show values or use bars.', 'Very small tables. Grouped bars are clearer.'],
      recipes: [
        { goal: 'See which combinations occur together', how: 'Clear the measure so cells count rows.' },
        { goal: 'Bring strong rows and columns together', how: 'Sort by value, largest first.' },
        { goal: 'Keep time in order', how: 'Sort by label, ascending.' },
        { goal: 'Read exact numbers', how: 'Turn on "Show values".' },
      ],
      interactions: ['Hover a cell to see its row, column, value and row count.', 'Click a cell to keep only its column value or exclude it.'],
    },
  },
  aliases: ['heat_map'],
  grid: true,
  labelOrder: true,
  limitAt: [50, 30],
  recommend: ({ g, g2, t, values, twoGroups }) => {
    if ((!g || !g2) && g && t) return [0.5, `You have a category column (${values(g)}) and ${t.name} to cross in a grid.`];
    return twoGroups(0.58, 'A grid shows which combinations stand out.', { roomy: true });
  },
};
