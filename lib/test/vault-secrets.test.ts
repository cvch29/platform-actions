import { describe, expect, it } from 'vitest';

import { parseVaultCatalog, resolveVaultKey, vaultSecretNames } from '../src/vault-secrets.js';

const CATALOG = `
rules:
  - key: CD
    match:
      cp_vertical: tribu-canales-digitales
  - key: CDCASH
    match:
      cp_vertical: tribu-canales-digitales
      cp_squad: cash
  - key: UR
    match:
      cp_vertical: tribu-canales-tradicionales
  - key: DT
    match:
      cp_technology: python
repos:
  ms-legacy-pagos: UR
`;

describe('vault approles', () => {
  const c = parseVaultCatalog(CATALOG);

  it('excepción por repo', () => {
    expect(resolveVaultKey(c, 'ms-legacy-pagos', { cp_vertical: 'tribu-canales-digitales' })).toEqual({
      key: 'UR',
      reason: 'repos.ms-legacy-pagos',
    });
  });

  it('gana la regla más específica', () => {
    expect(resolveVaultKey(c, 'ms-a', { cp_vertical: 'tribu-canales-digitales', cp_squad: 'cash' })).toMatchObject({
      key: 'CDCASH',
    });
    expect(resolveVaultKey(c, 'ms-b', { cp_vertical: 'tribu-canales-digitales', cp_squad: 'bifrost' })).toMatchObject({
      key: 'CD',
    });
  });

  it('sin regla o ambiguo devuelve error', () => {
    expect(resolveVaultKey(c, 'ms-c', { cp_vertical: 'coe-cloud' })).toMatchObject({
      error: expect.stringContaining('ninguna'),
    });
    expect(
      resolveVaultKey(c, 'fun-d', { cp_vertical: 'tribu-canales-tradicionales', cp_technology: 'python' }),
    ).toMatchObject({ error: expect.stringContaining('ambiguas') });
  });

  it('valida el catálogo', () => {
    expect(() => parseVaultCatalog('repos: {}\n')).toThrow('rules');
    expect(() => parseVaultCatalog('rules:\n  - key: cd\n    match: {cp_vertical: x}\n')).toThrow('key inválida');
    expect(() => parseVaultCatalog('rules:\n  - key: CD\n    match: {}\n')).toThrow('al menos una');
    expect(() => parseVaultCatalog('rules: []\nrepos:\n  ms-x: bad\n')).toThrow('clave inválida');
  });

  it('nombres de los secretos por ambiente', () => {
    expect(vaultSecretNames('CD')).toEqual([
      'DEV_CD_VAULT_ROLE_ID',
      'DEV_CD_VAULT_SECRET_ID',
      'QA_CD_VAULT_ROLE_ID',
      'QA_CD_VAULT_SECRET_ID',
      'PROD_CD_VAULT_ROLE_ID',
      'PROD_CD_VAULT_SECRET_ID',
    ]);
  });
});
