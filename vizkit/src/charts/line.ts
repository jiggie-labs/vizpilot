import { measure, axis, curve, showPoints, SORT_CLICK, oneTrend, type ChartDef } from './shared';

export const line: ChartDef = {
  spec: {
    id: 'line', name: 'Line chart', family: 'trend', view: 'series',
    summary: 'Shows how one number changes along time or another ordered axis.',
    origin: { kind: 'standard', text: 'A common chart type, used by William Playfair in 1786.', credits: [{ name: 'William Playfair', url: 'https://en.wikipedia.org/wiki/William_Playfair' }] },
    roles: [axis('Time or order'), measure('the height of the line')],
    options: [curve, showPoints], supports: { aggregate: true, sort: true, limit: false, groupBy: true },
    guide: {
      howToRead: ['Left to right is the order of time (or of the number). Height is the value.', 'Slope is the rate of change: steeper means faster. The vertical axis may not start at zero, so check it before judging how big a change is.', 'Each point combines all rows at that position using the aggregate.'],
      goodFor: ['Trends, turning points, seasons and sudden changes.'],
      notGoodFor: ['Categories with no order, because the line suggests a progression that isn’t there. Use bars.', 'Only two or three points in time. Bars are clearer.'],
      recipes: [
        { goal: 'Compare trends between groups', how: 'Group by a category column. The chart becomes a multi-line chart.' },
        { goal: 'Zoom in on a period', how: 'Add a "between" filter on the date or year column.' },
        { goal: 'See the typical level rather than the total', how: 'Set the aggregate to mean or median. Sums rise simply because a period has more rows.' },
        { goal: 'Check how much data is behind the line', how: 'Clear the measure to plot the number of rows over time.' },
      ],
      interactions: ['Hover to see the value at that point.', SORT_CLICK + ' A date or number axis always runs in its own order.'],
    },
  },
  trend: true,
  split: 'multi_line',
  recommend: oneTrend(0.9, 0.2),
};
