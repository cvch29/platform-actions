import { describe, expect, it } from 'vitest';

import { plan } from '../src/plan.js';

describe('github-team', () => {
  it('altas, bajas e idempotencia (sin distinguir mayúsculas)', () => {
    const cur = new Set(['ana', 'bea']);
    expect(plan(cur, ['Ana', 'carlos'], 'add')).toEqual([
      ['Ana', 'sin cambios (ya estaba)'],
      ['carlos', 'alta'],
    ]);
    expect(plan(cur, ['bea', 'dani'], 'remove')).toEqual([
      ['bea', 'baja'],
      ['dani', 'sin cambios (no estaba)'],
    ]);
    expect(plan(new Set(), ['ana'], 'create')).toEqual([['ana', 'alta']]);
  });
});
