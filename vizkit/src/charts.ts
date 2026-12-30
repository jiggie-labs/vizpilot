/**
 * Every chart type, as data, one file each in `charts/`. The `guide` text is what the help panel shows and what an agent
 * reads to answer "how would I use this chart to do X, and why?", so keep it specific and true.
 */
import { bar } from './charts/bar';
import { groupedBar } from './charts/grouped_bar';
import { stackedBar } from './charts/stacked_bar';
import { lollipop } from './charts/lollipop';
import { line } from './charts/line';
import { multiLine } from './charts/multi_line';
import { area } from './charts/area';
import { stackedArea } from './charts/stacked_area';
import { pie } from './charts/pie';
import { donut } from './charts/donut';
import { histogram } from './charts/histogram';
import { lifeflow } from './charts/lifeflow';
import { box } from './charts/box';
import { strip } from './charts/strip';
import { scatter } from './charts/scatter';
import { bubble } from './charts/bubble';
import { heatmap } from './charts/heatmap';
import { treemap } from './charts/treemap';
import { sunburst } from './charts/sunburst';
import { radar } from './charts/radar';
import { treelike } from './charts/treelike';
import type { ChartDef } from './charts/shared';
import { VizError, type ChartSpec } from './types';

/** In gallery order. */
export const CHART_DEFS: ChartDef[] = [
  bar, groupedBar, stackedBar, lollipop, line, multiLine, area, stackedArea,
  pie, donut, histogram, box, strip, scatter, bubble, heatmap, treemap, sunburst, radar, treelike, lifeflow,
];
export const CHART_SPECS: ChartSpec[] = CHART_DEFS.map((d) => d.spec);

const byId = new Map(CHART_DEFS.map((d) => [d.spec.id, d]));
const byAlias = new Map(CHART_DEFS.flatMap((d) => (d.aliases ?? []).map((alias): [string, string] => [alias, d.spec.id])));

/** Accepts small variations of an id, such as "Bar chart" or "stacked-bar". Null if it matches nothing. */
export function findChartId(text: string): string | null {
  const id = text.trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/_(chart|plot|graph)$/, '');
  if (byId.has(id)) return id;
  return byAlias.get(id) ?? null;
}

export function getChartDef(id: string): ChartDef {
  const def = byId.get(id);
  if (!def) throw new VizError(`There is no chart type "${id}". Choose one of: ${CHART_SPECS.map((s) => s.id).join(', ')}.`);
  return def;
}

export const getChartSpec = (id: string): ChartSpec => getChartDef(id).spec;
