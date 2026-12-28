/**
 * Every chart type, as data. The `guide` text is what the help panel shows and what an agent reads to answer
 * "how would I use this chart to do X, and why?", so keep it specific and true.
 */
import { VizError, type ChartSpec, type ColumnType, type OptionSpec, type RoleSpec } from './types';

const ANY: ColumnType[] = ['number', 'category', 'date', 'text', 'boolean'];
const GROUPS: ColumnType[] = ['category', 'text', 'boolean', 'number'];
const NUMBER: ColumnType[] = ['number'];

// ---------- Roles used by several charts ----------

const measure = (what: string): RoleSpec => ({
  role: 'y', label: 'Measure', accepts: ANY, required: false,
  description: `The number that sets ${what}, combined by the aggregate. Leave empty to count rows. A column that isn't a number can only be counted as distinct values.`,
});
const categories = (label: string, description: string, accepts: ColumnType[] = ANY): RoleSpec => ({ role: 'x', label, accepts, required: true, description });
const groups = (label: string, description: string, required: boolean): RoleSpec => ({
  role: 'color', label, accepts: GROUPS, required, description: `${description} A number column works if it has few distinct values. Beyond 20 groups, the smallest become "Other".`,
});
const axis = (label: string): RoleSpec => ({ role: 'x', label, accepts: ['date', 'number', 'category'], required: true, description: 'The horizontal axis, usually a date or a year. Long date ranges are combined by week, month or year.' });
const numberRole = (role: 'x' | 'y', label: string, description: string): RoleSpec => ({ role, label, accepts: NUMBER, required: true, description });
const levels = (label: string): RoleSpec => ({
  role: 'levels', label, accepts: GROUPS, required: true,
  description: 'The columns to nest, outermost first. The order matters: each level splits the one before it. A number column works if it has few distinct values.',
});

// ---------- Options used by several charts ----------

const orientation: OptionSpec = {
  key: 'orientation', label: 'Direction', kind: 'select', default: 'auto',
  choices: [{ value: 'auto', label: 'Automatic' }, { value: 'vertical', label: 'Vertical' }, { value: 'horizontal', label: 'Horizontal' }],
  description: 'Automatic turns the chart on its side when category names are too long or too many to fit under it.',
};
const normalize: OptionSpec = {
  key: 'normalize', label: 'Show as percent', kind: 'boolean', default: false,
  description: 'Stretches every stack to 100%, so shares can be compared and totals no longer show.',
};
const curve: OptionSpec = {
  key: 'curve', label: 'Line shape', kind: 'select', default: 'straight',
  choices: [{ value: 'straight', label: 'Straight' }, { value: 'smooth', label: 'Smooth' }, { value: 'step', label: 'Steps' }],
  description: 'Smooth lines look calmer but suggest values between the points that were never measured.',
};
const showPoints: OptionSpec = { key: 'showPoints', label: 'Show points', kind: 'boolean', default: false, description: 'Marks each value on the line.' };
const showValues = (initial: boolean): OptionSpec => ({ key: 'showValues', label: 'Show values', kind: 'boolean', default: initial, description: 'Writes each value on its mark, where it fits.' });
const logScale = (key: 'logX' | 'logY', name: string): OptionSpec => ({
  key, label: `Log ${name} axis`, kind: 'boolean', default: false,
  description: 'Each step multiplies instead of adding. Spreads out data with a few huge values. Only positive values can be shown.',
});

const ALL = { aggregate: true, sort: true, limit: true, groupBy: true };
const HOVER = 'Hover a mark to see its exact value and how many rows it stands for.';
const PICK = 'Click a bar, slice or legend entry to keep only it or exclude it. This adds a filter.';
const PICK_POINT = 'Click a mark to keep only its category or exclude it. This adds a filter.';
const SORT_CLICK = 'Click an axis title to sort by it. Click again to flip the order.';

export const CHART_SPECS: ChartSpec[] = [
  {
    id: 'bar', name: 'Bar chart', family: 'comparison', view: 'series',
    summary: 'Compares one number across categories, one bar each.',
    roles: [categories('Categories', 'One bar for each value.'), measure('the bar length')],
    options: [orientation, showValues(false)], supports: ALL,
    guide: {
      howToRead: [
        'Each bar is one value of the category column. Its length is the measure, starting from zero, so a bar twice as long means twice as much.',
        'With no measure, the length is the number of rows.',
      ],
      goodFor: ['Ranking categories from most to least.', 'Comparing sizes precisely: people judge lengths along a shared baseline better than angles or areas.'],
      notGoodFor: ['Showing how values spread within a category, because each bar is a single summary number. Use a box plot or strip plot.', 'Long time series, where a line shows the shape better.'],
      recipes: [
        { goal: 'Find the top 10', how: 'Sort by value, largest first, then set the limit to 10.' },
        { goal: 'See how common each value is', how: 'Clear the measure so the bars count rows.' },
        { goal: 'Compare a typical value rather than a total', how: 'Set the aggregate to mean or median. Median is safer when a few rows are extreme.' },
        { goal: 'Split each bar by a second column', how: 'Group by that column. The chart becomes a grouped bar chart.' },
        { goal: 'Fit long names', how: 'Set the direction to horizontal.' },
      ],
      interactions: [HOVER, PICK, SORT_CLICK],
    },
  },
  {
    id: 'grouped_bar', name: 'Grouped bar chart', family: 'comparison', view: 'series',
    summary: 'Compares a number across two category columns, with bars side by side.',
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
  {
    id: 'stacked_bar', name: 'Stacked bar chart', family: 'part-to-whole', view: 'series',
    summary: 'Shows each category’s total and the groups that make it up.',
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
  {
    id: 'lollipop', name: 'Lollipop chart', family: 'comparison', view: 'series',
    summary: 'A lighter bar chart: a dot on a thin line for each category.',
    roles: [categories('Categories', 'One dot for each value.'), measure('the dot position')],
    options: [orientation, showValues(false)], supports: ALL,
    guide: {
      howToRead: ['The dot’s position on the axis is the value. The thin line only leads back to the name and zero.'],
      goodFor: ['Rankings of about 10 to 30 categories, where solid bars would look heavy.', 'Values that are all similar and large, since the eye goes to the dots.'],
      notGoodFor: ['Two category columns at once. Grouping changes it to a grouped bar chart.', 'Time series. Use a line.'],
      recipes: [
        { goal: 'Make a clean ranking', how: 'Sort by value, largest first, and limit to 20.' },
        { goal: 'Look a name up quickly', how: 'Sort by label, ascending, for alphabetical order.' },
        { goal: 'Show the lowest values', how: 'Sort by value, smallest first, then set a limit.' },
      ],
      interactions: [HOVER, PICK, SORT_CLICK],
    },
  },
  {
    id: 'line', name: 'Line chart', family: 'trend', view: 'series',
    summary: 'Shows how one number changes along time or another ordered axis.',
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
  {
    id: 'multi_line', name: 'Multi-line chart', family: 'trend', view: 'series',
    summary: 'Compares trends between groups, one line each.',
    roles: [axis('Time or order'), measure('the height of the lines'), groups('Lines', 'One coloured line for each value.', true)],
    options: [curve, showPoints], supports: { aggregate: true, sort: true, limit: false, groupBy: true },
    guide: {
      howToRead: ['Each colour is one group. Compare heights at the same horizontal position, and slopes for the speed of change.', 'Lines that cross have swapped rank. Lines drawing apart mean a widening gap.', 'A gap or short line means the group has no rows there.'],
      goodFor: ['Seeing which groups rise, fall, meet or part.', 'About 2 to 8 lines.'],
      notGoodFor: ['Dozens of lines, which tangle. Filter to a few or use a heatmap.', 'Adding groups up to a total. Use a stacked area chart.'],
      recipes: [
        { goal: 'Focus on a few groups', how: 'Add an "in" filter on the group column with the values you want.' },
        { goal: 'See every group when there are many', how: 'Change to a heatmap, where each group gets a row.' },
        { goal: 'See the overall trend', how: 'Clear the group column to go back to one line.' },
      ],
      interactions: ['Hover to see each group’s value at that point.', 'Click a name in the legend to keep only that group or exclude it.'],
    },
  },
  {
    id: 'area', name: 'Area chart', family: 'trend', view: 'series',
    summary: 'A line chart filled to zero, stressing the amount as well as the change.',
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
  {
    id: 'stacked_area', name: 'Stacked area chart', family: 'part-to-whole', view: 'series',
    summary: 'Shows a total over time and the groups that make it up.',
    roles: [axis('Time or order'), measure('the thickness of each band'), groups('Bands', 'One coloured band for each value.', true)],
    options: [curve, normalize], supports: { aggregate: true, sort: true, limit: false, groupBy: true },
    guide: {
      howToRead: ['A band’s thickness at any point is that group’s value. The top edge of the stack is the total.', 'Only the bottom band has a flat base. A higher band can look like it is rising only because the ones below it are.', 'As percent, thickness is the share of the total at that moment.'],
      goodFor: ['Showing a total growing or shrinking and which groups drive it.', 'Showing shares shifting over time, with "Show as percent" on.'],
      notGoodFor: ['Reading one middle group’s trend exactly. Use a multi-line chart.', 'Means, rates or percentages, because the bands are added together. Use sum or count.'],
      recipes: [
        { goal: 'See how the mix changes', how: 'Turn on "Show as percent".' },
        { goal: 'Check one group’s own trend', how: 'Filter to that group, or change to a multi-line chart.' },
        { goal: 'Reduce clutter', how: 'Filter the band column to the groups that matter.' },
      ],
      interactions: ['Hover to see each group’s value at that point.', 'Click a name in the legend to keep only that group or exclude it.'],
    },
  },
  ...(['pie', 'donut'] as const).map((id): ChartSpec => ({
    id, name: id === 'pie' ? 'Pie chart' : 'Donut chart', family: 'part-to-whole', view: 'series',
    summary: id === 'pie' ? 'Shows how a whole splits into a few parts.' : 'A pie chart with a hole, showing how a whole splits into a few parts.',
    roles: [categories('Slices', 'One slice for each value. Best with 2 to 6.', GROUPS), measure('the slice size')],
    options: [showValues(true)], supports: { aggregate: true, sort: true, limit: true, groupBy: false },
    guide: {
      howToRead: [
        id === 'pie' ? 'The full circle is the total. A slice’s angle is its share of it.' : 'The full ring is the total. The length of each arc is its share of it.',
        'With a limit set, everything past it is combined into one slice called "Other", so the shares stay true.',
      ],
      goodFor: ['One simple message about shares, such as "two thirds are X".', 'About 2 to 6 parts that together make a real whole.'],
      notGoodFor: ['Comparing slices of similar size, because angles are hard to judge. Use bars.', 'Means, medians, minimums or maximums, which don’t add up to a whole. Use sum or count.', 'Many categories, or negative values, which can’t be drawn as slices.'],
      recipes: [
        { goal: 'Show each value’s share of the rows', how: 'Clear the measure so slices count rows.' },
        { goal: 'Show the share of a total amount', how: 'Pick the number as the measure and set the aggregate to sum.' },
        { goal: 'Tidy up many small slices', how: 'Sort by value, largest first, and limit to 5. The rest become "Other".' },
        { goal: 'Compare close values', how: 'Change to a bar chart. Your columns carry over.' },
      ],
      interactions: ['Hover a slice to see its value and its share of the total.', PICK],
    },
  })),
  {
    id: 'histogram', name: 'Histogram', family: 'distribution', view: 'bins',
    summary: 'Shows how the values of one number column are spread.',
    roles: [numberRole('x', 'Values', 'The number to cut into ranges.'), groups('Groups', 'Splits each bar by colour.', false)],
    options: [{ key: 'bins', label: 'Number of bars', kind: 'number', min: 3, max: 100, default: 20, description: 'About how many ranges to cut the values into. Edges are rounded, so the exact number can differ.' }],
    supports: { aggregate: false, sort: false, limit: false, groupBy: true },
    guide: {
      howToRead: ['The horizontal axis is cut into equal ranges. Each bar’s height is how many rows fall in that range.', 'One hump means a typical value, two humps often mean two mixed groups, and a long tail means a few extreme values.', 'A value on an edge counts in the bar to its right.'],
      goodFor: ['Seeing the shape of a number: typical values, spread, skew, gaps and outliers.', 'Checking data before choosing between mean and median.'],
      notGoodFor: ['Comparing many groups. Use a box plot.', 'Category columns. Use a bar chart that counts rows.'],
      recipes: [
        { goal: 'See more detail', how: 'Raise the number of bars. Lower it if the shape looks noisy.' },
        { goal: 'Find out whether two humps are two groups', how: 'Group by a category column and see if each colour has its own hump.' },
        { goal: 'Look past extreme values', how: 'Add a filter such as "less than" on the same column.' },
      ],
      interactions: ['Hover a bar to see its range and row count.', 'When grouped, click a colour to keep only that group or exclude it.'],
    },
  },
  {
    id: 'box', name: 'Box plot', family: 'distribution', view: 'boxes',
    summary: 'Compares the spread of a number between groups using quartiles.',
    roles: [numberRole('y', 'Values', 'The number whose spread is shown.'), { ...categories('Groups', 'One box for each value. Leave empty for a single box.', GROUPS), required: false }],
    options: [{ key: 'showOutliers', label: 'Show outliers', kind: 'boolean', default: true, description: 'Draws values far from the box as dots.' }],
    supports: { aggregate: false, sort: true, limit: true, groupBy: true },
    guide: {
      howToRead: ['The line inside the box is the median: half the rows are above it and half below.', 'The box holds the middle half of the rows, from the first to the third quartile. A tall box means varied values.', 'Whiskers reach the furthest values within 1.5 box heights of the box. Dots beyond them are outliers.'],
      goodFor: ['Comparing typical values and spread between several groups at once.', 'Spotting outliers.'],
      notGoodFor: ['Groups with only a few rows, where quartiles mean little. Use a strip plot.', 'Showing two humps, which a box hides. Use a histogram.'],
      recipes: [
        { goal: 'Rank groups by typical value', how: 'Sort by value. Boxes are ordered by their median.' },
        { goal: 'Judge whether two groups really differ', how: 'Compare the boxes. If they barely overlap, the difference is large next to the usual spread. This is a visual guide, not a statistical test.' },
        { goal: 'See the rows behind a box', how: 'Change to a strip plot. Your columns carry over.' },
      ],
      interactions: ['Hover a box to see its median, quartiles and row count.', PICK_POINT, SORT_CLICK],
    },
  },
  {
    id: 'strip', name: 'Strip plot', family: 'distribution', view: 'points',
    summary: 'Draws every row as a dot, lined up by group.',
    roles: [numberRole('y', 'Values', 'The number that sets each dot’s height.'), { ...categories('Groups', 'One column of dots for each value. Leave empty for a single one.', GROUPS), required: false }],
    options: [{ key: 'jitter', label: 'Spread dots sideways', kind: 'boolean', default: true, description: 'Moves dots left and right so they don’t hide each other. The sideways position means nothing.' }],
    supports: { aggregate: false, sort: true, limit: true, groupBy: true },
    guide: {
      howToRead: ['Each dot is one row and its height is the value. Dense clumps are common values.', 'Any sideways scatter within a group is only there to separate the dots.', 'Above 2,000 rows, an even sample is drawn.'],
      goodFor: ['Small groups, where every row matters.', 'Showing gaps, clusters and single outliers that a box plot hides.'],
      notGoodFor: ['Many thousands of rows, which blur together. Use a box plot or histogram.', 'Reading exact medians. Use a box plot.'],
      recipes: [
        { goal: 'Find who the outlier is', how: 'Hover the dot furthest from the others to see its label.' },
        { goal: 'Order groups by typical value', how: 'Sort by value. Groups are ordered by their median.' },
        { goal: 'Summarize the groups', how: 'Change to a box plot.' },
      ],
      interactions: ['Hover a dot to see its row’s label and value.', PICK_POINT, SORT_CLICK],
    },
  },
  {
    id: 'scatter', name: 'Scatter plot', family: 'relationship', view: 'points',
    summary: 'Shows whether two numbers move together, one dot per row.',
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
  {
    id: 'bubble', name: 'Bubble chart', family: 'relationship', view: 'points',
    summary: 'A scatter plot with a third number shown as bubble size.',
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
  {
    id: 'heatmap', name: 'Heatmap', family: 'relationship', view: 'series',
    summary: 'A grid of two columns, with colour strength showing a number.',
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
  {
    id: 'treemap', name: 'Treemap', family: 'hierarchy', view: 'hierarchy',
    summary: 'Nested rectangles whose areas show each part of a whole.',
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
  {
    id: 'sunburst', name: 'Sunburst', family: 'hierarchy', view: 'hierarchy',
    summary: 'Rings that split outward, each ring one more column.',
    roles: [levels('Rings'), measure('the arc length')],
    options: [], supports: ALL,
    guide: {
      howToRead: ['The centre is everything. The inner ring splits it by the first column, and each ring outside splits its parent by the next.', 'An arc’s angle is its share of the whole. Outer arcs look bigger for the same share, so compare angles, not areas.', 'With a count or sum, parts hidden by a limit are drawn together as a grey "+N more".'],
      goodFor: ['Two or three levels of shares, where the overall make-up matters more than exact values.'],
      notGoodFor: ['Many small parts, whose arcs become slivers with no room for names. Use a treemap or the treelike chart.', 'Exact comparison. Use bars.', 'Means or medians, which don’t add up to a whole. Use sum or count.'],
      recipes: [
        { goal: 'Look inside one part', how: 'Filter the first column to that value, so it fills the ring.' },
        { goal: 'Change what is split first', how: 'Move a column to the front of the levels.' },
        { goal: 'Reduce slivers', how: 'Set a limit to keep the largest N parts inside each parent, or remove the last level.' },
      ],
      interactions: ['Hover an arc to see its value and share.', 'Click an arc that has parts outside it to fold them away, and again to open it.', 'Click an outermost arc, or a legend entry, to keep only it or exclude it.'],
    },
  },
  {
    id: 'radar', name: 'Radar chart', family: 'comparison', view: 'series',
    summary: 'Values on spokes around a centre, joined into a shape.',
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
  {
    id: 'treelike', name: 'Treelike', family: 'hierarchy', view: 'hierarchy',
    summary: 'Nests any columns into a left-to-right tree, so you can see how their values combine.',
    credit: { name: 'Sigfried Gold', url: 'https://sigfried.github.io/blog/treelike/' },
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
];

const byId = new Map(CHART_SPECS.map((s) => [s.id, s]));

/** Accepts small variations of an id, such as "Bar chart" or "stacked-bar". Null if it matches nothing. */
export function findChartId(text: string): string | null {
  const id = text.trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/_(chart|plot|graph)$/, '');
  if (byId.has(id)) return id;
  const aliases: Record<string, string> = { doughnut: 'donut', multiline: 'multi_line', boxplot: 'box', scatterplot: 'scatter', column: 'bar', tree: 'treelike', heat_map: 'heatmap', tree_map: 'treemap', spider: 'radar' };
  return aliases[id] ?? null;
}

export function getChartSpec(id: string): ChartSpec {
  const spec = byId.get(id);
  if (!spec) throw new VizError(`There is no chart type "${id}". Choose one of: ${CHART_SPECS.map((s) => s.id).join(', ')}.`);
  return spec;
}
