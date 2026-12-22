import { describe, expect, it } from 'vitest';

import { commentBody, extractKeys, invalidReason, projectOf } from '../src/issues.js';

describe('jira-sync', () => {
  it('extractKeys: únicos, sin falsos positivos con filtro de proyectos', () => {
    const text = 'feat(api): pedidos [ORD-12]\nfix: UTF-8 en nombres (ORD-12, PAY-7)\nMerge release/1.2.0 x-ABC-1';
    expect(extractKeys(text)).toEqual(['ORD-12', 'UTF-8', 'PAY-7']);
    expect(extractKeys(text, ['ord', 'PAY'])).toEqual(['ORD-12', 'PAY-7']);
    expect(extractKeys('ORD-0 y ORD-01 no son claves')).toEqual([]);
  });

  it('invalidReason: inexistente o cerrado', () => {
    expect(invalidReason(undefined)).toMatch(/no existe/);
    expect(invalidReason({ status: { name: 'Hecho', statusCategory: { key: 'done' } } })).toBe('está cerrado (Hecho)');
    expect(
      invalidReason({ summary: 'x', status: { name: 'En curso', statusCategory: { key: 'indeterminate' } } }),
    ).toBeUndefined();
  });

  it('projectOf', () => expect(projectOf('CORE2-45')).toBe('CORE2'));

  it('commentBody v2 texto y v3 ADF con enlaces', () => {
    expect(commentBody('hola', 2)).toEqual({ body: 'hola' });
    const adf = commentBody('Release v1.2.0\nVer https://github.com/o/r/releases/tag/v1.2.0', 3) as {
      body: { content: { content: { text: string; marks?: unknown[] }[] }[] };
    };
    expect(adf.body.content).toHaveLength(2);
    expect(adf.body.content[1]!.content[1]).toMatchObject({
      text: 'https://github.com/o/r/releases/tag/v1.2.0',
      marks: [{ type: 'link' }],
    });
  });
});
