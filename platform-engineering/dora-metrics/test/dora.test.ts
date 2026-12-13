import { describe, expect, it } from 'vitest';

import { dora, hours, median, restores, versionOf, type Run } from '../src/dora.js';

const r = (kind: Run['kind'], end: string, ok = true): Run => ({ kind, ok, end: new Date(end), version: 'v1.0.0' });

describe('dora-metrics', () => {
  it('mediana, versión y formato', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(versionOf('prod v1.2.3')).toBe('v1.2.3');
    expect(versionOf('prod main')).toBe('');
    expect([hours(null), hours(0.5), hours(10), hours(72)]).toEqual(['—', '30 min', '10.0 h', '3.0 d']);
  });

  it('un rollback revierte el despliegue vigente, una sola vez', () => {
    const runs = [
      r('prod', '2026-01-01T00:00:00Z'),
      r('rollback', '2026-01-01T02:00:00Z'),
      r('rollback', '2026-01-01T03:00:00Z'),
      r('prod', '2026-01-02T00:00:00Z'),
      r('prod', '2026-01-03T00:00:00Z', false),
    ];
    expect(restores(runs)).toHaveLength(1);
    expect(dora(runs, [4, 8], 14)).toEqual({
      deploys: 2,
      failedRuns: 1,
      rollbacks: 2,
      perWeek: 1,
      changeFailureRate: 50,
      leadHours: 6,
      restoreHours: 2,
    });
  });

  it('sin despliegues no inventa una tasa', () => {
    expect(dora([], [], 30).changeFailureRate).toBeNull();
  });
});
