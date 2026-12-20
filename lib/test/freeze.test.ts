import { describe, expect, it } from 'vitest';

import { addException, blocking, instant, parseFreezes, prune, upsert } from '../src/freeze.js';

const F = {
  id: 'cierre',
  from: '2026-12-24T18:00:00-05:00',
  to: '2026-12-26T08:00:00-05:00',
  reason: 'r',
  by: 'ana',
  exceptions: [],
};

describe('deploy-freeze', () => {
  it('bloquea solo dentro de la ventana y sin excepción', () => {
    const during = new Date('2026-12-25T12:00:00Z');
    expect(blocking([F], during, 'ms-a')).toHaveLength(1);
    expect(blocking([F], new Date('2026-12-24T22:00:00Z'), 'ms-a')).toHaveLength(0);
    expect(blocking([F], new Date('2026-12-26T13:00:00Z'), 'ms-a')).toHaveLength(0);
    const ex = addException([F], 'cierre', 'ms-a');
    expect(blocking(ex, during, 'ms-a')).toHaveLength(0);
    expect(blocking(ex, during, 'ms-b')).toHaveLength(1);
  });

  it('JSON inválido o sin zona horaria falla', () => {
    expect(parseFreezes('')).toEqual([]);
    expect(() => parseFreezes('{}')).toThrow('lista');
    expect(() => parseFreezes('[{"id":"x"}]')).toThrow('from');
    expect(() => instant('2026-12-24T18:00:00', 'from')).toThrow('zona horaria');
  });

  it('upsert y prune', () => {
    expect(upsert([F], { ...F, reason: 'otro' })).toEqual([{ ...F, reason: 'otro' }]);
    expect(prune([F], new Date('2027-01-01T00:00:00Z'))).toEqual([]);
    expect(() => addException([F], 'nada', 'x')).toThrow('nada');
  });
});
