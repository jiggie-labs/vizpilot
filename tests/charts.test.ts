import { describe, expect, it } from 'vitest';
import type { TreeNode } from '../vizkit/src/types';
import { colorDepth, colorNodes } from '../web/src/charts/hierarchy';

const node = (name: string, children: TreeNode[] = []) => ({ name, children, hiddenChildren: 0 }) as unknown as TreeNode;

describe('treemap and sunburst colours', () => {
  const names = (root: TreeNode) => colorNodes(root).map((n) => n.name);
  it('follow the first level', () => {
    const root = node('All', [node('Asia', [node('Japan')]), node('Africa', [node('Kenya')])]);
    expect(colorDepth(root)).toBe(1);
    expect(names(root)).toEqual(['Asia', 'Africa']);
  });
  it('follow the next level that splits when the first has one value', () => {
    const root = node('All', [node('Africa', [node('Kenya'), node('Egypt')])]);
    expect(colorDepth(root)).toBe(2);
    expect(names(root)).toEqual(['Kenya', 'Egypt']);
  });
  it('stay on a lone value with nothing under it', () => {
    expect(names(node('All', [node('Africa')]))).toEqual(['Africa']);
  });
});
