import { describe, expect, it } from 'vitest';

import { mb, normalizeRef, select } from '../src/select.js';

describe('normalizeRef', () => {
  it('acepta ramas, PRs y tags', () => {
    expect(normalizeRef('')).toBe('');
    expect(normalizeRef('main')).toBe('refs/heads/main');
    expect(normalizeRef('feat/login')).toBe('refs/heads/feat/login');
    expect(normalizeRef('refs/pull/12/merge')).toBe('refs/pull/12/merge');
    expect(normalizeRef('refs/tags/v1.2.3')).toBe('refs/tags/v1.2.3');
  });

  it('rechaza refs inválidas', () => {
    expect(() => normalizeRef('refs/remotes/x')).toThrow(/inválida/);
    expect(() => normalizeRef('feat/../main')).toThrow(/inválida/);
    expect(() => normalizeRef('rama con espacios')).toThrow(/inválida/);
  });
});

describe('select', () => {
  const now = new Date('2026-12-30T00:00:00Z');
  const caches = [
    { id: 1, key: 'a', last_accessed_at: '2026-12-29T00:00:00Z' },
    { id: 2, key: 'b', last_accessed_at: '2026-12-01T00:00:00Z' },
    { id: 3, key: 'c' },
  ];

  it('sin antigüedad devuelve todas', () => {
    expect(select(caches, 0, now)).toHaveLength(3);
  });

  it('filtra por días sin uso', () => {
    expect(select(caches, 7, now).map((c) => c.id)).toEqual([2, 3]);
  });
});

describe('mb', () => {
  it('formatea en MB', () => {
    expect(mb(1_572_864)).toBe('1.5');
  });
});
