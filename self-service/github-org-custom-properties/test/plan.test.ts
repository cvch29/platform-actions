import { describe, expect, it } from 'vitest';

import { DESIRED, plan } from '../src/plan.js';

describe('plan de custom properties', () => {
  it('crea todo en una organización vacía', () => {
    expect(plan([]).map((p) => p.action)).toEqual(DESIRED.map(() => 'crear'));
  });
  it('idempotente y nunca quita valores permitidos', () => {
    const current = DESIRED.map((p) => ({ ...p }));
    current[2] = { ...current[2]!, allowed_values: ['legacy', ...current[2]!.allowed_values!] };
    const res = plan(current);
    expect(res.map((p) => p.action)).toEqual(DESIRED.map(() => 'sin cambios'));
    expect(res[2]!.want.allowed_values).toContain('legacy');
    const missing = plan([{ ...DESIRED[4]!, allowed_values: ['tbd'] }]).find(
      (p) => p.want.property_name === 'branching',
    )!;
    expect(missing.action).toBe('actualizar');
    expect(missing.want.allowed_values).toEqual(['tbd', 'gitflow']);
  });
  it('tipo distinto = conflicto', () => {
    expect(
      plan([{ property_name: 'family', value_type: 'string' }]).find((p) => p.want.property_name === 'family')!.action,
    ).toBe('conflicto');
  });
});
