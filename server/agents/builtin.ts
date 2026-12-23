// The assistant without a model: simple rules over the message, using the same tools as the real one.
import { CHART_SPECS, VizError } from '../../vizkit/src/index';
import type { Aggregate, DatasetProfile, FilterOp, Row, VizAction, VizState } from '../../vizkit/src/types';
import { findDataset, loadRows } from '../datasets/store';
import { findOwnViz, listSteps } from '../viz/store';
import { tools, type ToolContext } from './tools';

export const HELP = `I can change the chart or explain it. For example:
- "group by <column>" or "ungroup"
- "sort by value descending", "top 10", "show all"
- "only <value>", "exclude <value>", "clear filters"
- "make it a pie", "use <column> for the y axis", "average of <column>"
- "undo" or "redo"
- "how do I read this?", "what does this show?", "which charts fit?"`;

interface Situation {
  profile: DatasetProfile;
  state: VizState;
  rows: Row[];
}

type Plan = { actions: VizAction[] } | { say: string };

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return previous[b.length]!;
}

/** The column a few words mean, forgiving case, plurals, part names and small typos. */
export function matchColumn(phrase: string, profile: DatasetProfile): string | null {
  const wanted = squash(phrase.replace(/^\s*(the|a|an)\s+/i, '').replace(/\s+(column|field)\s*$/i, ''));
  if (!wanted) return null;
  const names = profile.columns.map((c) => ({ name: c.name, key: squash(c.name) }));
  const singular = (s: string) => s.replace(/ies$/, 'y').replace(/s$/, '');
  const found =
    names.find((n) => n.key === wanted) ??
    names.find((n) => singular(n.key) === singular(wanted)) ??
    (wanted.length >= 3 ? names.filter((n) => n.key.startsWith(wanted) || n.key.includes(wanted)).sort((a, b) => a.key.length - b.key.length)[0] : undefined) ??
    names.filter((n) => distance(n.key, wanted) <= (wanted.length > 5 ? 2 : wanted.length > 3 ? 1 : 0)).sort((a, b) => distance(a.key, wanted) - distance(b.key, wanted))[0];
  return found?.name ?? null;
}

function matchChart(phrase: string): string | null {
  const text = phrase.toLowerCase().replace(/[_-]/g, ' ').replace(/\b(chart|graph|plot|diagram|view)s?\b/g, '').replace(/^\s*(an?|the)\s+/, '').trim();
  const wanted = squash(text);
  if (!wanted) return null;
  const names = CHART_SPECS.flatMap((c) => [c.id, c.name.replace(/\b(chart|graph|plot|diagram)\b/gi, '')].map((n) => ({ id: c.id, key: squash(n) })));
  const aliases: Record<string, string> = { doughnut: 'donut', scatterplot: 'scatter', boxplot: 'box', heat: 'heatmap', tree: 'treelike', column: 'bar', spider: 'radar' };
  return (
    names.find((n) => n.key === wanted)?.id ??
    names.find((n) => n.key === wanted.replace(/s$/, ''))?.id ??
    aliases[wanted] ??
    // The longest name inside the words, so that "stacked bar" isn't read as "bar".
    names.filter((n) => n.key && wanted.includes(n.key)).sort((a, b) => b.key.length - a.key.length)[0]?.id ??
    null
  );
}

/** A value as written in the data, and which column holds it. */
function findValue(wanted: string, situation: Situation, only?: string): { column: string; value: Row[string] } | null {
  const key = wanted.trim().replace(/^["'“‘]|["'”’]$/g, '').toLowerCase();
  if (!key) return null;
  const used = [situation.state.encoding.x, situation.state.encoding.color, ...(situation.state.encoding.levels ?? [])];
  const columns = only ? [only] : [...new Set([...used.filter((c): c is string => Boolean(c)), ...situation.profile.columns.map((c) => c.name)])];
  for (const column of columns) {
    for (const row of situation.rows) {
      const value = row[column];
      if (value !== null && value !== undefined && String(value).toLowerCase() === key) return { column, value };
    }
  }
  return null;
}

function filterPlan(text: string, exclude: boolean, situation: Situation): Plan {
  const { profile } = situation;
  let rest = text.replace(/^(rows\s+)?(where|to|by|on|for)\s+/i, '').trim();
  let column: string | null = null;
  let op: FilterOp | null = null;
  const compare = /^(.+?)\s*(>=|<=|!=|=|>|<|\bis not\b|\bis at least\b|\bis at most\b|\bis over\b|\bis under\b|\bis\b|\bequals\b|\bover\b|\babove\b|\bunder\b|\bbelow\b|\bcontains\b|\bto\b|:)\s*(.+)$/i.exec(rest);
  if (compare && (column = matchColumn(compare[1]!, profile))) {
    const word = compare[2]!.toLowerCase();
    const operators: Record<string, FilterOp> = {
      '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', '!=': 'neq', 'is not': 'neq', 'is at least': 'gte', 'is at most': 'lte',
      'is over': 'gt', over: 'gt', above: 'gt', 'is under': 'lt', under: 'lt', below: 'lt', contains: 'contains',
    };
    op = operators[word] ?? null;
    rest = compare[3]!.trim();
  }
  if (op && op !== 'neq') {
    const number = Number(rest.replace(/,/g, ''));
    return { actions: [{ type: 'add_filter', filter: { column: column!, op, value: op === 'contains' || Number.isNaN(number) ? rest : number } }] };
  }
  if (op === 'neq') exclude = !exclude;
  const whole = findValue(rest, situation, column ?? undefined);
  const parts = whole ? [rest] : rest.split(/\s*(?:,|\band\b|\bor\b)\s*/i).filter(Boolean);
  const values: Row[string][] = [];
  for (const part of parts) {
    const found = findValue(part, situation, column ?? undefined);
    if (!found) return { say: `I couldn't find "${part}"${column ? ` in ${column}` : ' in the data'}. Check the spelling, or name the column: "filter <column> = <value>".` };
    column ??= found.column;
    values.push(found.value);
  }
  if (!values.length) return { say: HELP };
  return { actions: [{ type: 'add_filter', filter: { column: column!, op: exclude ? 'not_in' : 'in', value: values } }] };
}

const AGGREGATES: Record<string, Aggregate> = {
  sum: 'sum', total: 'sum', mean: 'mean', average: 'mean', avg: 'mean', median: 'median', count: 'count', min: 'min', minimum: 'min',
  max: 'max', maximum: 'max', distinct: 'distinct',
};

/** What a request to change the chart means. Null: not a change we know. */
function plan(text: string, situation: Situation): Plan | null {
  const { profile, state } = situation;
  const actions = (...list: VizAction[]): Plan => ({ actions: list });
  const unknown = (phrase: string): Plan => ({ say: `I don't see a column like "${phrase}". The columns are: ${profile.columns.map((c) => c.name).join(', ')}.` });
  const column = (phrase: string, use: (name: string) => VizAction[]): Plan => {
    const name = matchColumn(phrase, profile);
    return name ? { actions: use(name) } : unknown(phrase);
  };
  let m: RegExpExecArray | null;

  if (/^(clear|remove|reset|drop)( all)?( the)? filters?$/.test(text)) return actions({ type: 'clear_filters' });
  if (/^(show (all|everything)( of them| values| rows| bars)?|remove( the)? limit|no limit)$/.test(text)) return actions({ type: 'set_limit', limit: null });
  if (/^(expand|unfold|open)( all| everything)$/.test(text)) return actions({ type: 'expand_all' });
  if (/^(reset|start over|reset (the )?chart)$/.test(text)) return actions({ type: 'reset' });
  if (/\bungroup\b|\b(remove|stop|clear|no)\b.*\bgroup(ing|s)?\b/.test(text)) return actions({ type: 'group_by', column: null });
  if ((m = /\b(?:group|colou?r|split|break (?:it |this |them )?down|segment)(?: it| this| them| the \w+)? by (.+)$/.exec(text))) {
    return column(m[1]!, (name) => [{ type: 'group_by', column: name }]);
  }
  if ((m = /\b(?:sort|order|rank)(?:ed)?\b(.*)$/.exec(text))) {
    const rest = m[1]!;
    const asc = /\b(asc|ascending|smallest|lowest|least|a to z|a-z|increasing)\b/.test(rest);
    const desc = /\b(desc|descending|biggest|largest|highest|most|z to a|z-a|decreasing|reverse)\b/.test(rest);
    const what = rest.replace(/\b(it|this|them|by|in|the|order|first|asc|ascending|desc|descending|smallest|lowest|least|biggest|largest|highest|most|increasing|decreasing|reverse|alphabetically|a to z|z to a|a-z|z-a)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const named = what ? matchColumn(what, profile) : null;
    const byLabel = /\b(label|name|alphabet\w*|a to z|a-z|z-a|z to a)\b/.test(rest) || (named !== null && named === state.encoding.x);
    const by = /\b(none|original)\b/.test(rest) ? 'none' : byLabel ? 'label' : 'value';
    return actions({ type: 'set_sort', by, order: asc ? 'asc' : desc ? 'desc' : by === 'label' ? 'asc' : 'desc' });
  }
  if ((m = /\b(?:top|limit(?: it)?(?: to)?|only the first)\s+(\d{1,4})\b/.exec(text))) {
    const limit: VizAction = { type: 'set_limit', limit: Number(m[1]) };
    const supportsSort = CHART_SPECS.find((c) => c.id === state.chartType)?.supports.sort;
    return supportsSort && state.sort.by !== 'value' ? actions({ type: 'set_sort', by: 'value', order: 'desc' }, limit) : actions(limit);
  }
  if ((m = /\b(?:use|put|set|make|show|plot)\s+(.+?)\s+(?:for|as|on|to)\s+(?:the\s+)?(x|y|size|colou?r|slices?)(?:[ -]?axis)?$/.exec(text))) {
    const role = m[2]!.startsWith('col') ? 'color' : m[2]!.startsWith('slice') ? 'x' : (m[2] as 'x' | 'y' | 'size');
    return column(m[1]!, (name) => [{ type: 'set_encoding', role, column: name }]);
  }
  if ((m = /^(?:set|change)\s+(?:the\s+)?(x|y|size|colou?r)(?:[ -]?axis)?\s+to\s+(.+)$/.exec(text))) {
    const role = m[1]!.startsWith('col') ? 'color' : (m[1] as 'x' | 'y' | 'size');
    return column(m[2]!, (name) => [{ type: 'set_encoding', role, column: name }]);
  }
  if ((m = /\b(?:make (?:it|this)|turn (?:it|this) into|switch to|change (?:it |this )?(?:in)?to|show (?:it |this )?as|convert (?:it |this )?(?:in)?to|use an?)\s+(.+)$/.exec(text)) ||
      (m = /^(?:as )?an? (.+ (?:chart|graph|plot))$/.exec(text))) {
    const chart = matchChart(m[1]!);
    if (chart) return actions({ type: 'set_chart_type', chartType: chart });
  }
  if (/\bcount (the )?(rows|records)\b|^count$/.test(text)) {
    return actions({ type: 'set_encoding', role: 'y', column: null }, { type: 'set_aggregate', aggregate: 'count' });
  }
  if ((m = /\b(sum|total|mean|average|avg|median|count|min|minimum|max|maximum|distinct)(?: values?)?(?: of| for)?\s+(.+)$/.exec(text))) {
    const aggregate = AGGREGATES[m[1]!]!;
    return column(m[2]!, (name) => [{ type: 'set_encoding', role: 'y', column: name }, { type: 'set_aggregate', aggregate }]);
  }
  if ((m = /\b(?:nest(?: it| this)? by|add(?: a)? level(?: for)?)\s+(.+)$/.exec(text)) ||
      (m = /^add\s+(.+?)(?:\s+(?:to|into) (?:the )?(?:tree|levels?|hierarchy)|\s+as an? (?:new )?level)?$/.exec(text))) {
    return column(m[1]!, (name) => [{ type: 'add_level', column: name }]);
  }
  if ((m = /^(?:remove|drop|delete|take out)\s+(.+?)(?:\s+from (?:the )?(?:tree|levels?|hierarchy|chart)|\s+level|\s+filter)?$/.exec(text))) {
    const name = matchColumn(m[1]!.replace(/^(the )?filter (on|for) /, ''), profile);
    if (name && /\bfilter\b/.test(text)) return actions({ type: 'remove_filter', column: name });
    if (name && state.encoding.levels?.includes(name)) return actions({ type: 'remove_level', column: name });
    if (name && state.filters.some((f) => f.column === name)) return actions({ type: 'remove_filter', column: name });
    return filterPlan(m[1]!, true, situation);
  }
  if ((m = /^(?:filter out|exclude|hide|without)\s+(.+)$/.exec(text))) return filterPlan(m[1]!, true, situation);
  if ((m = /^(?:filter(?: it| this)?(?: to| by| on| for)?|only(?: show| include| keep)?|show only|keep only|just(?: show)?)\s+(.+)$/.exec(text))) {
    return filterPlan(m[1]!, false, situation);
  }
  // Just a chart's name, such as "pie chart".
  if (/\b(chart|graph|plot)$/.test(text) || CHART_SPECS.some((c) => squash(c.id) === squash(text))) {
    const chart = matchChart(text);
    if (chart) return actions({ type: 'set_chart_type', chartType: chart });
  }
  return null;
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

export async function builtinReply(ctx: ToolContext, message: string): Promise<string> {
  const text = message.toLowerCase().replace(/\s+/g, ' ').trim()
    .replace(/[.!?]+$/, '').replace(/^(please |can you |could you |would you |now |then |and |let'?s |i want to |i'?d like to )+/, '').replace(/ please$/, '');
  try {
    const viz = await findOwnViz(ctx.db, ctx.vizId, ctx.userId);
    if (text === 'undo' || text === 'go back' || text === 'redo') {
      const last = (await listSteps(ctx.db, ctx.vizId)).length - 1;
      const index = viz.head + (text === 'redo' ? 1 : -1);
      if (index < 0) return 'There is nothing to undo.';
      if (index > last) return 'There is nothing to redo.';
      const result = (await tools.go_to_step!(ctx, { index })) as { step_summary: string };
      return `${text === 'redo' ? 'Redone' : 'Undone'}. The chart is now at step ${index}: ${sentence(result.step_summary)}`;
    }
    if (/\bhow (do|can|should|would) (i|you|we) (read|use|interpret)\b|\bwhat (is|kind of|type of)\b.*\b(chart|graph|plot)\b(?!.*\bshow)|\bwhat can i do\b|\bexplain (this |the )?(chart|graph|plot)\b/.test(text)) {
      return ((await tools.chart_guide!(ctx, {})) as { guide: string }).guide;
    }
    if (/\b(which|what|other) (charts?|graphs?|plots?|visuali[sz]ations?)\b|\b(suggest|recommend)\b/.test(text)) {
      const { suggestions } = (await tools.suggest_charts!(ctx, {})) as { suggestions: { name: string; reason: string }[] };
      return `Charts that fit this dataset:\n${suggestions.slice(0, 5).map((s) => `- ${s.name}: ${s.reason}`).join('\n')}`;
    }
    if (/\bwhat (does (this|it|the chart) show|am i (looking at|seeing)|is this showing)\b|\b(summari[sz]e|describe)\b|\bwhat'?s (this|in (this|the) (chart|data))\b/.test(text)) {
      return ((await tools.look_at_chart!(ctx, {})) as { shows: string }).shows;
    }
    const dataset = await findDataset(ctx.db, viz.dataset_id, ctx.userId);
    const [step] = await ctx.db.query('SELECT state FROM steps WHERE viz_id = $1 AND idx = $2', [ctx.vizId, viz.head]);
    const situation = { profile: dataset.profile, state: step!.state, rows: await loadRows(ctx.db, ctx.db, dataset.id) };
    const planned = plan(text, situation);
    if (!planned) return HELP;
    if ('say' in planned) return planned.say;
    const result = (await tools.change_chart!(ctx, { actions: planned.actions, note: message })) as { summary: string };
    return sentence(result.summary);
  } catch (error) {
    if (error instanceof VizError) return `I couldn't do that: ${sentence(error.message)}`;
    throw error;
  }
}
