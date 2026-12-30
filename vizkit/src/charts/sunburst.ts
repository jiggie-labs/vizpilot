import { measure, levels, ALL, nest, type ChartDef } from './shared';

export const sunburst: ChartDef = {
  spec: {
    id: 'sunburst', name: 'Sunburst', family: 'hierarchy', view: 'hierarchy',
    summary: 'Rings that split outward, each ring one more column.',
    origin: { kind: 'standard', text: 'A common chart type, studied at Georgia Tech by John Stasko under the name SunBurst.', credits: [{ name: 'John Stasko', url: 'https://sites.cc.gatech.edu/gvu/ii/sunburst' }] },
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
  areas: true,
  recommend: nest(0.08),
};
