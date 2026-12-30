import { describe, expect, it } from 'vitest';
import { CHART_SPECS } from './index';

describe('origins', () => {
  it('every chart says where its design came from', () => {
    for (const { id, origin, adds } of CHART_SPECS) {
      expect(['standard', 'adapted', 'original'], id).toContain(origin.kind);
      expect(origin.text, id).toMatch(/\.$/);
      if (origin.kind !== 'standard') expect(origin.credits?.length, id).toBeGreaterThan(0);
      if (adds) expect(adds.length, id).toBeGreaterThan(0);
    }
  });

  it('links are https', () => {
    for (const { id, origin } of CHART_SPECS) for (const c of origin.credits ?? []) {
      expect(c.name, id).toBeTruthy();
      expect(new URL(c.url).protocol, id).toBe('https:');
    }
  });
});
