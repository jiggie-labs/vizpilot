import { isDeepStrictEqual } from 'node:util';
import { computeView } from 'vizkit';
import type { ChartView, DatasetProfile, Row, VizState } from 'vizkit';

/** The last view drawn from each set of rows. Rows are never changed, and are dropped with the few that are kept unpacked. */
const last = new WeakMap<Row[], { state: VizState; view: ChartView }>();

/**
 * computeView, once for each settings in a row. One chat message can ask what a chart shows more than once, and on a large
 * dataset each drawing takes about a second. Nothing may change the view it gets back.
 */
export function drawView(state: VizState, rows: Row[], profile: DatasetProfile): ChartView {
  const before = last.get(rows);
  if (before && isDeepStrictEqual(before.state, state)) return before.view;
  const view = computeView(state, rows, profile);
  last.set(rows, { state, view });
  return view;
}
