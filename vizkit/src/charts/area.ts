import { measure, axis, curve, SORT_CLICK, oneTrend, type ChartDef } from './shared';

export const area: ChartDef = {
  spec: {
    id: 'area', name: 'Area chart', family: 'trend', view: 'series',
    summary: 'A line chart filled to zero, stressing the amount as well as the change.',
    origin: { kind: 'standard', text: 'A common chart type, used by William Playfair in 1786.', credits: [{ name: 'William Playfair', url: 'https://en.wikipedia.org/wiki/William_Playfair' }] },
    roles: [axis('Time or order'), measure('the height of the area')],
    options: [curve], supports: { aggregate: true, sort: true, limit: false, groupBy: true },
    guide: {
      howToRead: ['The top edge is the value and the fill runs down to zero, so the height always shows the full amount.'],
      goodFor: ['Volumes over time, such as rainfall, sales or counts, where the amount matters as much as the trend.'],
      notGoodFor: ['Small changes on a large value, which look flat because the axis starts at zero. Use a line.', 'Values such as temperatures or ratings, where zero has no special meaning.'],
      recipes: [
        { goal: 'Show what makes up the total', how: 'Group by a category column. The chart becomes a stacked area chart.' },
        { goal: 'See small changes', how: 'Change to a line chart, whose axis can fit the data.' },
        { goal: 'Show totals per period', how: 'Set the aggregate to sum, or clear the measure to count rows.' },
      ],
      interactions: ['Hover to see the value at that point.', SORT_CLICK + ' A date or number axis always runs in its own order.'],
    },
  },
  trend: true,
  split: 'stacked_area',
  recommend: oneTrend(0.6, 0.15),
};
