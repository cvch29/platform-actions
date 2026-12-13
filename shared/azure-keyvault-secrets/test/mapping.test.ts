import { describe, expect, it } from 'vitest';

import { masks, parseMapping } from '../src/mapping.js';

describe('azure-keyvault-secrets', () => {
  it('parseMapping', () => {
    expect(parseMapping('# c\nDB_PASSWORD = orders-db\nAPI_KEY=k1\n')).toEqual([
      ['DB_PASSWORD', 'orders-db'],
      ['API_KEY', 'k1'],
    ]);
    expect(() => parseMapping('')).toThrow('ningún');
    expect(() => parseMapping('db=x')).toThrow('inválida');
    expect(() => parseMapping('A=x\nA=y')).toThrow('repetida');
  });

  it('enmascara también líneas y forma JSON', () => {
    expect(masks('linea1\nlinea2')).toEqual(['linea1\nlinea2', 'linea1\\nlinea2', 'linea1', 'linea2']);
  });
});
