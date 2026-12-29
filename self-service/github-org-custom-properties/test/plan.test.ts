import { describe, expect, it } from 'vitest';

import { DESIRED, plan } from '../src/plan.js';

describe('plan de custom properties', () => {
  it('crea todo en una organización vacía', () => {
    expect(plan([]).map((p) => p.action)).toEqual(DESIRED.map(() => 'crear'));
  });
  it('idempotente y nunca quita valores permitidos', () => {
    const at = (name: string) => DESIRED.findIndex((p) => p.property_name === name);
    const current = DESIRED.map((p) => ({ ...p }));
    const d = at('dominio');
    current[d] = { ...current[d]!, allowed_values: ['legacy', ...current[d]!.allowed_values!] };
    const res = plan(current);
    expect(res.map((p) => p.action)).toEqual(DESIRED.map(() => 'sin cambios'));
    expect(res[d]!.want.allowed_values).toContain('legacy');
    const missing = plan([{ ...DESIRED[at('stack')]!, allowed_values: ['java'] }]).find(
      (p) => p.want.property_name === 'stack',
    )!;
    expect(missing.action).toBe('actualizar');
    expect(missing.want.allowed_values).toEqual(DESIRED[at('stack')]!.allowed_values);
  });
  it('tipo distinto = conflicto', () => {
    expect(
      plan([{ property_name: 'stack', value_type: 'string' }]).find((p) => p.want.property_name === 'stack')!.action,
    ).toBe('conflicto');
  });
});
