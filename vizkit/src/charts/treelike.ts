import { measure, levels, ALL, type ChartDef } from './shared';

export const treelike: ChartDef = {
  spec: {
    id: 'treelike', name: 'Treelike', family: 'hierarchy', view: 'hierarchy',
    summary: 'Nests any columns into a left-to-right tree, so you can see how their values combine.',
    origin: {
      kind: 'original', text: 'Designed by Sigfried Gold as TreeLike in 2013; the code here is a rewrite, with some new features.',
      credits: [{ name: 'Sigfried Gold', url: 'https://sigfried.github.io/blog/treelike/' }],
    },
    adds: [
      'A header naming each tree column, with its number of distinct values, and a legend.',
      'Links as wide as their share, and colour by first-level value, carried down each branch.',
      'Hovering highlights the path to the root and gives its rows and shares.',
      '"+N more" nodes instead of a column of hundreds, and zoom and pan.',
      'Sizes by a number column, such as its sum or mean, not only by rows.',
    ],
    roles: [levels('Tree levels'), measure('each node’s share')],
    options: [{
      key: 'share_of', label: 'Pie arcs show', kind: 'select', default: 'total',
      choices: [{ value: 'total', label: 'Share of all' }, { value: 'parent', label: 'Share of the parent' }],
      description: 'What the pie arc on each node is a share of: everything, or the node it hangs from.',
    }], supports: ALL,
    guide: {
      howToRead: [
        'Read from left to right. The root on the left is every row. Each tree column after it is one column of your data, named in the header with its number of distinct values.',
        'Each node is one value, inside the branch it hangs from. It shows how many rows match the whole path from the root to it, not how many have that value overall.',
        'The pie arc on a node and the width of its link show its share, so thick links are where most of the data goes. Colour follows the first level down each branch.',
        'With a sum or count, shares are of that amount. With a mean, median, minimum, maximum or distinct count, shares are of the rows, because those numbers don’t add up.',
        'A "+N more" node stands for children that exist but aren’t drawn.',
      ],
      goodFor: [
        'Seeing how two or more category columns relate: which values occur together, how often, and which never do.',
        'Exploring a dataset you don’t know yet, since any column can be nested under any other.',
        'Comparing group sizes at several levels at once.',
      ],
      notGoodFor: [
        'Number columns with many different values, which can’t be levels. Use them as the measure, or in a scatter plot or histogram.',
        'Trends over time. Use a line chart.',
        'Columns where nearly every row is different, such as names or ids, except as a last level with a limit.',
      ],
      recipes: [
        { goal: 'See how two columns relate', how: 'Nest one under the other, for example Region under Continent. Then swap their order. The first order answers "within each continent, which regions?" and the second "within each region, which continents?". If every branch of one order has a single child, that column decides the other.' },
        { goal: 'Find which values of A occur with a value of B', how: 'Put B first and A second, then find the B value and read its children. To see only that branch, add a filter for the B value.' },
        { goal: 'Compare group sizes', how: 'Sort by value, largest first, and compare the row counts, arcs and link widths of nodes with the same parent. Set a number as the measure with the aggregate sum to compare amounts instead of rows.' },
        { goal: 'Check whether a split differs between groups', how: 'Nest the split column under the group column, set the pie arcs to show the share of the parent, and compare the same value’s arc across the branches.' },
        { goal: 'Hide detail you don’t need', how: 'Fold a node by clicking it. Its children are tucked away but still counted. Use "expand all" to open everything again.' },
        { goal: 'Keep a wide tree readable', how: 'Set the limit, which here means the top N children of each node, after sorting. The rest are counted in a "+N more" node.' },
      ],
      interactions: [
        'Click a node to fold or unfold its branch. Click a node in the last column to keep only that value or exclude it.',
        'Click a "+N more" node to show more children under every node.',
        'Hover a node to highlight the path to the root and see its rows, its share of its parent and its share of all.',
        'Use the sidebar to add, remove and reorder columns. Scroll to zoom and drag to pan.',
      ],
    },
  },
  aliases: ['tree'],
  phrase: 'treelike chart',
  limitAt: [12, 12],
  startLevels: 3,
  startByCounting: true,
  rowShares: true,
  recommend: ({ p, usable, values, noGroup }) => {
    if (usable.length >= 2) return [usable.length >= 3 ? 0.88 : 0.74, `You have ${usable.length} category columns (${usable.slice(0, 3).map((c) => c.name).join(', ')}${usable.length > 3 ? ' and more' : ''}) to nest, to see how their values combine.`];
    if (p.groups.length) return [0.25, `Only one category column (${values(p.groups[0]!)}) suits a tree. It shines with two or more.`];
    return [0, noGroup];
  },
};
