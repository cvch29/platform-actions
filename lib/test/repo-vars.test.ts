import { describe, expect, it } from 'vitest';

import { diffVars, parseVars } from '../src/repo-vars.js';

describe('repo vars', () => {
  it('lee los valores como texto exacto', () => {
    expect(parseVars('A: 0.10\nB: true\nC: \'{"dev":1}\'\n', 'dev.yml')).toEqual({
      A: '0.10',
      B: 'true',
      C: '{"dev":1}',
    });
    expect(parseVars('', 'dev.yml')).toEqual({});
  });

  it('rechaza nombres, secretos y valores inválidos', () => {
    expect(() => parseVars('log_level: x\n', 'dev.yml')).toThrow('nombre inválido');
    expect(() => parseVars('GITHUB_X: x\n', 'dev.yml')).toThrow('nombre inválido');
    expect(() => parseVars('JIRA_API_TOKEN: x\n', 'dev.yml')).toThrow('parece un secreto');
    expect(() => parseVars('A:\n  b: c\n', 'dev.yml')).toThrow('debe ser un texto');
    expect(() => parseVars('A: ""\n', 'dev.yml')).toThrow('sin valor');
    expect(() => parseVars('- a\n', 'dev.yml')).toThrow('mapa');
  });

  it('calcula altas, cambios y bajas', () => {
    expect(diffVars({ A: '1', B: '2', C: '3' }, { A: '1', B: '9', D: '4' })).toEqual([
      { name: 'B', action: 'update', value: '9' },
      { name: 'C', action: 'delete' },
      { name: 'D', action: 'create', value: '4' },
    ]);
  });
});
