import { describe, expect, it } from 'vitest';

import { detect } from '../src/flaky.js';

const s = (sha: string, at: string, tests: Record<string, 'p' | 'f'>, branch = 'main') => ({ sha, at, tests, branch });

describe('flaky-tests', () => {
  it('mismo commit con resultados distintos', () => {
    const r = detect([s('a', '1', { t: 'f', ok: 'p' }), s('a', '2', { t: 'p', ok: 'p' })], 3);
    expect(r).toEqual([{ name: 't', sameCommit: 1, flips: 1, failures: 1, runs: 2 }]);
  });

  it('rojo → verde por un arreglo no es intermitente', () => {
    expect(detect([s('a', '1', { t: 'f' }), s('b', '2', { t: 'p' })], 3)).toEqual([]);
  });

  it('alterna en la misma rama; ramas distintas no cuentan', () => {
    const seq = ['p', 'f', 'p', 'f'] as const;
    expect(
      detect(
        seq.map((v, i) => s(`c${i}`, String(i), { t: v })),
        3,
      )[0]?.flips,
    ).toBe(3);
    expect(
      detect(
        seq.map((v, i) => s(`c${i}`, String(i), { t: v }, `b${i}`)),
        3,
      ),
    ).toEqual([]);
  });
});
