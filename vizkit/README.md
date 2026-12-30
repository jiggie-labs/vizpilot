# vizkit

What a visualization is, as data. vizkit works out which charts suit a dataset, changes a chart's settings, computes what it should draw, and describes it in text for an AI agent. It has no DOM, no React and no dependencies, so the same code runs in the server, the browser and tests. Drawing is done elsewhere (`web/src/charts`).

## The one idea

A chart is `(rows, VizState) -> ChartView`. A `VizState` holds every setting, and it changes only through `VizAction`s. The controls people click and the tool an agent calls send the same actions, so an agent's change is identical to a person's and can be undone the same way.

## Example

```ts
import { applyActions, coerceRows, computeView, describeView, parseActions, profileDataset, recommendCharts } from 'vizkit';

const raw = [
  { Country: 'Japan', Continent: 'Asia', Population: '125,000,000' },
  { Country: 'India', Continent: 'Asia', Population: '1,430,000,000' },
  { Country: 'France', Continent: 'Europe', Population: '68,000,000' },
];
const profile = profileDataset(raw);        // column types and summary statistics
const rows = coerceRows(raw, profile);      // text cells to numbers, dates and booleans

const best = recommendCharts(profile)[0]!;  // { chartType, score, reason, state }
const actions = parseActions([              // checks untrusted input, such as an agent's tool call
  { type: 'set_chart_type', chartType: 'bar' },
  { type: 'set_encoding', role: 'x', column: 'continent' },
  { type: 'set_encoding', role: 'y', column: 'population' },
  { type: 'set_aggregate', aggregate: 'sum' },
]);
const { state, summary } = applyActions(best.state, actions, profile);
const view = computeView(state, rows, profile);     // what to draw
console.log(summary, describeView(state, view, profile));
```

A change that can't be made throws a `VizError`. Its message names the valid choices and can be shown to a person or returned to a model.

## Files

| File | What |
|---|---|
| `types.ts` | The contract: state, actions, specs, views |
| `profile.ts` | Column types, statistics, cell conversion |
| `charts/` | One file for each chart type: its spec and guide, its recommendation rule and its exceptions |
| `charts/shared.ts` | What a chart's definition is (`ChartDef`), and the roles, options and rules several charts share |
| `charts.ts` | The list of chart types, in gallery order, and looking one up |
| `columns.ts` | What a column's name and values say about it |
| `fit.ts` | Which columns can play which roles |
| `recommend.ts` | Starting states and recommendations |
| `filters.ts`, `actions.ts` | Changing a state, and checking one |
| `view.ts` | Computing what to draw, and the size caps |
| `sequences.ts` | LifeFlow's event sequences: the prefix tree, its caps and its text |
| `describe.ts` | Text for agents |
| `schema.ts` | The JSON Schema for tools, and `parseActions` |
| `stats.ts` | Number and label helpers |

## Good to know

- `aggregate: 'count'` counts rows even when `y` is set. Setting `y` to a column that isn't a number switches to `distinct`.
- Pies and donuts combine slices past the limit into "Other". Other charts leave them out and report `hidden`.
- With the `normalize` option, a series view's values are shares of 1.
- Hierarchy shares are of the value for counts and sums, and of the rows for other aggregates, which don't add up.
- Date or number axes with more than 200 values are combined into weeks, months, years or round steps. The subtitle says so.
- Missing values appear as `(missing)` in categories, and can be filtered by that name.
- LifeFlow takes three roles: `case`, `event` and `time`. A row missing any of them is left out, and counted in the subtitle. Events of one case at the same time go in the order of their names.
- A sequences view holds counts and typical gaps, never case ids. At every node, `cases` is `ends` plus the children's `cases` plus `more`, and at most 500 nodes are drawn, the biggest first.

## Adding a chart type

1. Copy the file in `charts/` of the most similar chart. It exports a `ChartDef`: the `spec` and a `recommend` rule. The spec's `view` is one of the existing kinds: `series`, `points`, `bins`, `boxes`, `hierarchy` or `sequences`. Write the guide with care, because agents answer questions from it. `origin` says where the design came from (`standard`, `adapted` from someone's published design, or `original` to VizPilot), with history and links only from pages you have read; `adds` lists what this version does beyond the usual, and is left out if there is nothing.
2. `recommend` returns a score from 0 to 1 and a reason in plain words. Use a rule from `charts/shared.ts` if one fits.
3. Where it behaves unlike others with its view, set the fields of `ChartDef` (`trend`, `pair`, `slices`, `split` and so on; `charts/shared.ts` says what each does). Shared code never tests a chart's id: for a new exception, add a field.
4. Add it to `CHART_DEFS` in `charts.ts`.
5. If its roles mean something new, check `defaultEncoding` in `recommend.ts` and `carryEncoding` in `actions.ts`.
6. Draw it in `web/src/charts`.
7. Run `npm run agents`, then `npx vitest run`. The tests go through every type, and switch between every pair. Update the count of 21 in `agent.test.ts`, `tests/agents.test.ts` and `tests/auth.test.ts`.

## Chart types

Required roles are in bold.

| Id | What it shows | Roles | Options | View |
|---|---|---|---|---|
| `bar` | Compares one number across categories, one bar each. | **x**, y | `orientation`, `showValues` | series |
| `grouped_bar` | Compares a number across two category columns, with bars side by side. | **x**, y, **color** | `orientation`, `showValues` | series |
| `stacked_bar` | Shows each category’s total and the groups that make it up. | **x**, y, **color** | `orientation`, `normalize`, `showValues` | series |
| `lollipop` | A lighter bar chart: a dot on a thin line for each category. | **x**, y | `orientation`, `showValues` | series |
| `line` | Shows how one number changes along time or another ordered axis. | **x**, y | `curve`, `showPoints` | series |
| `multi_line` | Compares trends between groups, one line each. | **x**, y, **color** | `curve`, `showPoints` | series |
| `area` | A line chart filled to zero, stressing the amount as well as the change. | **x**, y | `curve` | series |
| `stacked_area` | Shows a total over time and the groups that make it up. | **x**, y, **color** | `curve`, `normalize` | series |
| `pie` | Shows how a whole splits into a few parts. | **x**, y | `showValues` | series |
| `donut` | A pie chart with a hole, showing how a whole splits into a few parts. | **x**, y | `showValues` | series |
| `histogram` | Shows how the values of one number column are spread. | **x**, color | `bins` | bins |
| `box` | Compares the spread of a number between groups using quartiles. | **y**, x | `showOutliers` | boxes |
| `strip` | Draws every row as a dot, lined up by group. | **y**, x | `jitter` | points |
| `scatter` | Shows whether two numbers move together, one dot per row. | **x**, **y**, color | `trend`, `logX`, `logY` | points |
| `bubble` | A scatter plot with a third number shown as bubble size. | **x**, **y**, **size**, color | `logX`, `logY` | points |
| `heatmap` | A grid of two columns, with colour strength showing a number. | **x**, y, **color** | `showValues` | series |
| `treemap` | Nested rectangles whose areas show each part of a whole. | **levels**, y | `showValues` | hierarchy |
| `sunburst` | Rings that split outward, each ring one more column. | **levels**, y | none | hierarchy |
| `radar` | Values on spokes around a centre, joined into a shape. | **x**, y, color | `normalize` | series |
| `treelike` | Nests any columns into a left-to-right tree, so you can see how their values combine. | **levels**, y | `share_of` | hierarchy |
| `lifeflow` | Sums up many event sequences as a tree: which events follow which, for how many cases, and after how long. | **case**, **event**, **time** | `gap`, `events`, `branches` | sequences |
