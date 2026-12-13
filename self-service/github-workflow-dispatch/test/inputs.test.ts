import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { validateDispatchInputs } from '../src/inputs.js';

const WF = parse(`
on:
  workflow_dispatch:
    inputs:
      env: { type: choice, options: [dev, qa], required: true }
      force: { type: boolean, required: false, default: false }
      tag: { required: true, default: latest }
`);

describe('validateDispatchInputs', () => {
  it('acepta inputs válidos', () => expect(validateDispatchInputs(WF, { env: 'qa', force: 'true' })).toEqual([]));
  it('detecta no declarados, faltantes y valores inválidos', () => {
    const out = validateDispatchInputs(WF, { env: 'prod', force: 'si', extra: '1' });
    expect(out[0]).toBe('inputs no declarados en el workflow: extra');
    expect(out[1]).toContain('env=prod');
    expect(out[1]).toContain('force=si');
    expect(validateDispatchInputs(WF, {})[0]).toBe('faltan inputs obligatorios: env');
  });
  it('sin workflow_dispatch', () => {
    expect(validateDispatchInputs(parse('on: push'), {})).toEqual([
      'El workflow no tiene el trigger workflow_dispatch',
    ]);
    expect(validateDispatchInputs(parse('on: [push, workflow_dispatch]'), {})).toEqual([]);
  });
});
