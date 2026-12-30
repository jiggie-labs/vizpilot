import { measure, levels, showValues, ALL, nest, type ChartDef } from './shared';

export const treemap: ChartDef = {
  spec: {
    id: 'treemap', name: 'Treemap', family: 'hierarchy', view: 'hierarchy',
    summary: 'Nested rectangles whose areas show each part of a whole.',
    origin: { kind: 'standard', text: 'A common chart type, invented by Ben Shneiderman at the University of Maryland in the early 1990s.', credits: [{ name: 'Ben Shneiderman', url: 'https://en.wikipedia.org/wiki/Treemapping' }] },
    roles: [levels('Nesting'), measure('the rectangle area')],
    options: [showValues(true)], supports: ALL,
    guide: {
      howToRead: ['The whole area is the total. A rectangle’s area is its share, and rectangles inside it split it by the next column.', 'Position carries no meaning beyond keeping parts of the same group together.', 'With a count or sum, parts hidden by a limit are drawn together as a grey "+N more".'],
      goodFor: ['Seeing at a glance which parts dominate, across two or so levels.', 'Many parts of very different sizes in a small space.'],
      notGoodFor: ['Comparing similar sizes exactly. Use bars.', 'Following the path through levels. Use the treelike chart.', 'Means or medians, which don’t add up to a whole. Use sum or count.'],
      recipes: [
        { goal: 'Find what dominates', how: 'Look for the largest rectangles, then add a level to see what they are made of.' },
        { goal: 'Weigh by an amount instead of rows', how: 'Set the measure to a number and the aggregate to sum.' },
        { goal: 'Tidy up slivers', how: 'Sort by value, largest first, and set a limit to keep the N largest parts inside each parent. With a count or sum, the rest are drawn as a grey "+N more".' },
      ],
      interactions: ['Hover a rectangle to see its value and share.', 'Click a rectangle that has parts inside to fold it into one, and again to open it.', 'Click a rectangle with no parts inside, or a legend entry, to keep only it or exclude it.'],
    },
  },
  aliases: ['tree_map'],
  areas: true,
  recommend: nest(0),
};
