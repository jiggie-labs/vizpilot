/** Which colour a group gets. The hexes live in charts.css. */
import type { DatasetProfile } from '../../../vizkit/src/types';
import { isFolded } from './context';

export const SLOTS = 10;
export const slotColor = (i: number) => (i >= 0 && i < SLOTS ? `var(--viz-${i + 1})` : 'var(--viz-other)');
export const slotInk = (i: number) => (i >= 0 && i < SLOTS ? `var(--viz-${i + 1}-ink)` : 'var(--viz-other-ink)');

export interface Palette { color(name: string): string; ink(name: string): string; slot(name: string): number }

/**
 * A value keeps its colour when others are filtered out: its slot is its rank among the column's most common values in the
 * whole dataset. Values outside that list take the slots left over. "Other" and anything past ten colours are grey.
 */
export function makePalette(names: string[], column: string | undefined, profile: DatasetProfile): Palette {
  const top = profile.columns.find((c) => c.name === column)?.top ?? [];
  const slots = new Map<string, number>();
  const used = new Set<number>();
  const real = names.filter((n) => !isFolded(profile, column, n));
  for (const name of real) {
    const i = top.findIndex((t) => t.value === name);
    if (i >= 0 && i < SLOTS) { slots.set(name, i); used.add(i); }
  }
  const free = Array.from({ length: SLOTS }, (_, i) => i).filter((i) => !used.has(i));
  for (const name of real) if (!slots.has(name)) slots.set(name, free.shift() ?? -1);
  const slot = (name: string) => (names.length <= 1 && name === '' ? 0 : slots.get(name) ?? -1);
  return { slot, color: (n) => slotColor(slot(n)), ink: (n) => slotInk(slot(n)) };
}

export const SEQ = 7;
/** 1 to 7, for the --viz-seq-* ramp. */
export function seqStep(v: number, min: number, max: number): number {
  if (!(max > min)) return 4;
  return 1 + Math.min(SEQ - 1, Math.floor(((v - min) / (max - min)) * SEQ));
}
