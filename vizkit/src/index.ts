/**
 * vizkit's public surface. Everything else in this folder is private. See ../README.md.
 * Each function is pure: same input, same output, input never changed.
 */
export * from './types';

/** Column types and summary statistics, like R's summary(). `columns` fixes the order; default is the first row's keys. */
export { profileDataset } from './profile';
/** Turns parsed CSV text cells into numbers, booleans and nulls, using the profile's types. */
export { coerceRows } from './profile';
/** Both at once, for less work. */
export { prepareDataset } from './profile';

/** All chart types, in gallery order. */
export { CHART_SPECS, getChartSpec } from './charts';

/** Which charts suit this dataset, best first. Every chart type appears once; unsuitable ones score 0 with the reason. */
export { recommendCharts } from './recommend';
/** A sensible starting state for a chart type on this dataset. */
export { defaultState } from './recommend';

/** Applies one action. Throws VizError with a helpful message if it can't be done (unknown column, wrong type, ...). */
export { applyAction, applyActions } from './actions';
/** Null if the state fits the profile, else what is wrong. */
export { validateState } from './actions';

/** The data the chart draws. Never throws for a valid state: returns an EmptyView that says what is missing. */
export { computeView } from './view';
/** A gap between events in words, as in a SequencesView. */
export { gapText } from './sequences';
/** What an empty chart says when nothing explains it. */
export { NO_REASON } from './empty';
/** The column whose value names each dot of a scatter, bubble or strip chart in its tooltip. */
export { nameColumn } from './view';

/** What the chart shows right now, as text for an agent: title, axes, the biggest and smallest marks, totals. Under ~2,500 characters. */
export { describeView } from './describe';
/** A chart type's guide as text for an agent: how to read it, what it's good for, recipes, its controls and options. */
export { describeChartType } from './describe';
/** The current settings as text: chart type, each role's column, aggregate, sort, filters, limit, options. */
export { describeState } from './describe';
/** A dataset's columns as text: type, distinct values, range or top values. */
export { describeProfile } from './describe';

/** JSON Schema for a VizAction, for the agent's tool definition. */
export { ACTION_SCHEMA } from './schema';
/** Zod-free runtime check of an unknown value as a VizAction[]. Throws VizError. */
export { parseActions } from './schema';
