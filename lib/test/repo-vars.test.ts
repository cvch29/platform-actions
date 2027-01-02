import { describe, expect, it } from 'vitest';

import { diffVars, layerScopes, layerVars, parseVars, type Layer } from '../src/repo-vars.js';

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

  it('combina vertical, dominio y repo: gana la capa más específica', () => {
    const layers: Layer[] = [
      {
        origin: 'vertical',
        scopes: { repo: { RUNNER_DEFAULT: 'rg-cd', RUNNER_MACOS: 'macos-15' }, prod: { DEPLOY_MODE: 'helm' } },
      },
      { origin: 'vertical/backend-ms', scopes: { repo: { RUNNER_DEFAULT: 'rg-cd-backend' } } },
      { origin: 'repo', scopes: { repo: { RUNNER_DEPLOY: 'rg-legacy', RUNNER_MACOS: 'macos-15-xlarge' }, qa: {} } },
    ];
    expect(layerVars(layers, 'repo')).toEqual({
      vars: { RUNNER_DEFAULT: 'rg-cd-backend', RUNNER_MACOS: 'macos-15-xlarge', RUNNER_DEPLOY: 'rg-legacy' },
      origin: { RUNNER_DEFAULT: 'vertical/backend-ms', RUNNER_MACOS: 'repo', RUNNER_DEPLOY: 'repo' },
    });
    expect(layerVars(layers, 'prod').vars).toEqual({ DEPLOY_MODE: 'helm' });
    expect(layerVars(layers, 'dev')).toEqual({ vars: {}, origin: {} });
    expect(layerScopes(layers)).toEqual(['prod', 'qa']);
  });
});
