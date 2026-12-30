import { measure, categories, orientation, showValues, ALL, HOVER, PICK, SORT_CLICK, oneCategory, type ChartDef } from './shared';

export const lollipop: ChartDef = {
  spec: {
    id: 'lollipop', name: 'Lollipop chart', family: 'comparison', view: 'series',
    summary: 'A lighter bar chart: a dot on a thin line for each category.',
    origin: { kind: 'standard', text: 'A common, lighter variation on the bar chart.' },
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
  split: 'grouped_bar',
  recommend: oneCategory(0.6),
};
