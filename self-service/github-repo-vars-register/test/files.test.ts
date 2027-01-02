import { describe, expect, it } from 'vitest';

import { renderVars, repoVars } from '../src/files.js';

describe('repoVars', () => {
  it('marca los valores de ejemplo pendientes', () => {
    const { vars, pending } = repoVars(
      'AKS_CLUSTER_NAME_DEV: aks-default-dev\nAKS_RESOURCE_GROUP_DEV: rg-aks-default-dev\nDAST_ENGINE: zap\n',
      't.yml',
    );
    expect(Object.keys(vars)).toEqual(['AKS_CLUSTER_NAME_DEV', 'AKS_RESOURCE_GROUP_DEV', 'DAST_ENGINE']);
    expect(pending).toEqual(['AKS_CLUSTER_NAME_DEV', 'AKS_RESOURCE_GROUP_DEV']);
  });

  it('rechaza nombres de secreto', () => {
    expect(() => repoVars('DB_PASSWORD: x\n', 't.yml')).toThrow();
  });
});

describe('renderVars', () => {
  it('escribe NOMBRE: valor por línea', () => {
    expect(renderVars({ A: 'x', B: 'y' })).toBe('A: x\nB: y\n');
  });
});
