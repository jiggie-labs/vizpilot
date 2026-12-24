/** What counts as a mark on a drawn chart. The app's own check and the browser tests both use it. */
export const MARKS = [
  '.viz-mark > *', // bars, dots, cells, boxes, tiles, arcs
  '.tl-nodes > g', // Treelike
  'g[aria-label="line"] > path', // lines, whose marks have no class
  'g[aria-label="area"] > path',
  'g[aria-label="dot"] > circle',
].join(', ');

/** How many marks have any size. */
export function countMarks(root: Element): number {
  return [...root.querySelectorAll(MARKS)].filter((el) => {
    const { width, height } = el.getBoundingClientRect();
    return width > 0.5 || height > 0.5;
  }).length;
}
