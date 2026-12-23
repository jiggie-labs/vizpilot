import {
  CHART_SPECS, describeChartType, describeProfile, describeState, describeView, computeView, parseActions, recommendCharts, getChartSpec, VizError,
} from '../../vizkit/src/index';
import type { DatasetProfile, VizState } from '../../vizkit/src/types';
import { findDataset, loadRows } from '../datasets/store';
import type { Db, DbRow, Queryable } from '../db';
import { emitChanged } from '../events';
import { appendStep, findOwnViz, listSteps, setHead } from '../viz/store';

export interface ToolContext {
  db: Db;
  userId: string;
  vizId: string;
}

export type Tool = (ctx: ToolContext, args: any) => Promise<object>;

const MAX_HISTORY_LINES = 50;
const MAX_VALUES = 50;
const short = (text: string, max = 200) => (text.length > max ? `${text.slice(0, max)}…` : text);

async function current({ db, userId, vizId }: ToolContext, q: Queryable = db) {
  const viz = await findOwnViz(q, vizId, userId);
  const dataset = await findDataset(q, viz.dataset_id, userId);
  const [step] = await q.query('SELECT state FROM steps WHERE viz_id = $1 AND idx = $2', [vizId, viz.head]);
  return { viz, dataset, profile: dataset.profile as DatasetProfile, state: step!.state as VizState };
}

/** The chart's settings and what it shows now, as text. */
async function described(ctx: ToolContext, datasetId: string, state: VizState, profile: DatasetProfile) {
  const rows = await loadRows(ctx.db, ctx.db, datasetId);
  return {
    chart: describeState(state, profile),
    shows: describeView(state, computeView(state, rows, profile), profile),
  };
}

const lookAtChart: Tool = async (ctx) => {
  const { viz, dataset, profile, state } = await current(ctx);
  const steps = await listSteps(ctx.db, ctx.vizId);
  return {
    name: viz.name,
    ...(await described(ctx, dataset.id, state, profile)),
    dataset: `${dataset.name}\n${describeProfile(profile)}`,
    current_step: viz.head,
    history: steps.slice(-MAX_HISTORY_LINES).map((s) => `${s.index}. ${s.summary} (${s.by})`),
  };
};

const chartGuide: Tool = async (ctx, args) => {
  const id = typeof args?.chart_type === 'string' && args.chart_type ? args.chart_type : (await current(ctx)).state.chartType;
  getChartSpec(id);
  return { chart_type: id, guide: describeChartType(id), all_chart_types: CHART_SPECS.map((c) => `${c.id}: ${c.summary}`) };
};

const suggestCharts: Tool = async (ctx) => {
  const { profile } = await current(ctx);
  return {
    suggestions: recommendCharts(profile)
      .filter((r) => r.score > 0)
      .slice(0, 8)
      .map((r) => ({ chart_type: r.chartType, name: getChartSpec(r.chartType).name, score: r.score, reason: r.reason })),
  };
};

const columnValues: Tool = async (ctx, args) => {
  const { dataset, profile } = await current(ctx);
  const column = profile.columns.find((c) => c.name === args?.column);
  if (!column) throw new VizError(`There is no column "${short(String(args?.column))}". The columns are: ${profile.columns.map((c) => c.name).join(', ')}.`);
  const counts = new Map<string, number>();
  for (const row of await loadRows(ctx.db, ctx.db, dataset.id)) {
    const value = row[column.name];
    if (value === null || value === undefined) continue;
    counts.set(String(value), (counts.get(String(value)) ?? 0) + 1);
  }
  const values = [...counts].sort((a, b) => b[1] - a[1]).slice(0, MAX_VALUES).map(([value, count]) => ({ value: short(value), count }));
  const { top: _top, sample: _sample, ...summary } = column;
  return { column: summary, values, more_values: Math.max(0, counts.size - values.length) };
};

const changeChart: Tool = async (ctx, args) => {
  const actions = parseActions(args?.actions);
  if (!actions.length || actions.length > 20) throw new VizError('Give between 1 and 20 actions.');
  const done = await ctx.db.transaction(async (tx) => {
    const viz = await findOwnViz(tx, ctx.vizId, ctx.userId, true);
    const step = await appendStep(tx, viz, ctx.userId, actions, 'agent');
    await tx.query('UPDATE agent_turns SET steps = steps || $3::jsonb WHERE user_id = $1 AND viz_id = $2', [
      ctx.userId, ctx.vizId, JSON.stringify([step.index]),
    ]);
    return { ...step, datasetId: viz.dataset_id as string };
  });
  emitChanged(ctx.vizId, done.rev);
  return { summary: done.summary, step: done.index, ...(await described(ctx, done.datasetId, done.state, done.profile)) };
};

const goToStep: Tool = async (ctx, args) => {
  const index = Number(args?.index);
  const done = await ctx.db.transaction(async (tx) => {
    const viz: DbRow = await findOwnViz(tx, ctx.vizId, ctx.userId, true);
    const [step] = await tx.query('SELECT state, summary FROM steps WHERE viz_id = $1 AND idx = $2', [ctx.vizId, Number.isInteger(index) ? index : -1]);
    if (!step) throw new VizError(`There is no step ${short(String(args?.index), 20)}. Steps go from 0 to ${Number(viz.step_count) - 1}.`);
    const rev = await setHead(tx, ctx.vizId, index, step.state);
    const { profile } = await findDataset(tx, viz.dataset_id, ctx.userId);
    return { rev, state: step.state as VizState, summary: step.summary as string, profile: profile as DatasetProfile, datasetId: viz.dataset_id as string };
  });
  emitChanged(ctx.vizId, done.rev);
  return { step: index, step_summary: done.summary, ...(await described(ctx, done.datasetId, done.state, done.profile)) };
};

export const tools: Record<string, Tool> = {
  look_at_chart: lookAtChart,
  chart_guide: chartGuide,
  suggest_charts: suggestCharts,
  column_values: columnValues,
  change_chart: changeChart,
  go_to_step: goToStep,
};

export const CHANGING_TOOLS = new Set(['change_chart', 'go_to_step']);
