// Whether one answer was right: the chart's state is compared by code, the reply's words by the case's patterns.
import { applyActions, getChartSpec } from 'vizkit';
import type { DatasetProfile, VizState } from 'vizkit';
import { HELP } from '../server/agents/builtin';
import { REFUSAL } from '../server/agents/service';
import type { Case } from './cases';

export interface Observed {
  /** The chart just before the question. */
  start: VizState;
  /** The step before that one, for undo. */
  previous: VizState | null;
  /** The chart after the reply. */
  final: VizState;
  /** The final chart draws nothing. */
  empty: boolean;
  reply: string;
  profile: DatasetProfile;
}

/** One way to write a state, so that two charts that draw the same compare equal. */
export function normalize(state: VizState): Record<string, unknown> {
  const spec = getChartSpec(state.chartType);
  const filters = state.filters.map((f) => {
    const op = f.op === 'eq' ? 'in' : f.op === 'neq' ? 'not_in' : f.op;
    const list = Array.isArray(f.value) ? f.value : [f.value];
    const value = op === 'in' || op === 'not_in' ? [...list].sort() : f.value;
    return { column: f.column, op, value };
  });
  return {
    chartType: state.chartType,
    encoding: Object.fromEntries(Object.entries(state.encoding).sort(([a], [b]) => a.localeCompare(b))),
    ...(spec.supports.aggregate && { aggregate: state.aggregate }),
    ...(spec.supports.sort && { sort: `${state.sort.by} ${state.sort.by === 'none' ? '' : state.sort.order}` }),
    ...(spec.supports.limit && { limit: state.limit }),
    filters: filters.map((f) => JSON.stringify(f)).sort(),
    options: Object.fromEntries(spec.options.map((o) => [o.key, state.options[o.key] ?? o.default])),
    collapsed: [...state.collapsed].sort(),
  };
}

/** The parts of the chart that differ, such as "filters, limit". Empty: the same chart. */
export function differences(a: VizState, b: VizState): string[] {
  const [x, y] = [normalize(a), normalize(b)];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
}

/** Why the answer is wrong. None: it passed. `builtin` also takes the built-in assistant's list of what it can do as a refusal. */
export function check({ expect }: Case, seen: Observed, builtin = false): string[] {
  const problems: string[] = [];
  const { start, previous, final, reply, profile } = seen;
  const same = differences(start, final).length === 0;

  if (expect.undo) {
    if (!previous) problems.push('there was no step to go back to');
    else if (differences(previous, final).length) problems.push(`not undone (differs in ${differences(previous, final).join(', ')})`);
  } else if (expect.actions) {
    // The first list is the one reported against.
    const wrong = expect.actions.map((actions) => differences(applyActions(start, actions, profile).state, final));
    if (wrong.every((w) => w.length)) problems.push(same ? 'the chart was not changed' : `wrong chart (differs in ${wrong[0]!.join(', ')})`);
  } else if (expect.emptyOrSame) {
    if (!same && !seen.empty) problems.push(`changed the chart to something else (${differences(start, final).join(', ')})`);
  } else if (!same) problems.push(`changed the chart (${differences(start, final).join(', ')})`);

  if (!reply.trim()) problems.push('no reply');
  if (expect.refused && reply !== REFUSAL && !(builtin && reply === HELP)) problems.push('not refused');
  if (expect.refused === false && reply === REFUSAL) problems.push('refused');
  for (const rule of expect.says ?? []) if (!new RegExp(rule, 'i').test(reply)) problems.push(`reply lacks /${rule}/`);
  for (const rule of expect.never ?? []) if (new RegExp(rule, 'i').test(reply)) problems.push(`reply has /${rule}/`);
  return problems;
}
