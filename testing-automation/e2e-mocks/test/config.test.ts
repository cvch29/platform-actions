import { describe, expect, it } from 'vitest';

import { ConfigError, DEFAULT_CONFIGS, DEFAULT_CONTRACTS, parseConfig, pickExisting } from '../src/config.js';

describe('pickExisting', () => {
  it('elige el primer archivo que existe, en orden', () => {
    const files = new Set(['api/openapi.yml', 'api/openapi.json']);
    expect(pickExisting(DEFAULT_CONTRACTS, (p) => files.has(p))).toBe('api/openapi.yml');
    expect(pickExisting(DEFAULT_CONFIGS, (p) => p === 'e2e/e2e.yml')).toBe('e2e/e2e.yml');
    expect(pickExisting(DEFAULT_CONFIGS, () => false)).toBeUndefined();
  });
});

describe('parseConfig', () => {
  it('backend sin nada configurado: fuzz activo con valores por defecto', () => {
    const c = parseConfig('', 'java');
    expect(c.fuzz).toMatchObject({
      enabled: true,
      contract: 'api/openapi.yaml',
      maxExamples: 25,
      mode: 'positive',
      seed: 42,
    });
    expect(c.dependencies).toEqual([]);
    expect(c.service.timeoutSeconds).toBe(120);
  });

  it('mobile: fuzz apagado por defecto', () => {
    expect(parseConfig('dependencies: []', 'android').fuzz.enabled).toBe(false);
  });

  it('dependencias locales y remotas', () => {
    const c = parseConfig(
      `
dependencies:
  - name: inventory
    env: INVENTORY_URL
    contract: e2e/contracts/inventory.yaml
    mock: e2e/mocks/inventory.feature
  - name: products
    env: PRODUCTS_API_URL
    contract: { repo: cvch29/ms-products-tbd, ref: v1.2.0, path: api/openapi.yaml }
service:
  env: { INVENTORY_TOKEN: e2e, TIMEOUT: 1500 }
`,
      'nodejs',
    );
    expect(c.dependencies).toEqual([
      {
        name: 'inventory',
        env: 'INVENTORY_URL',
        contract: { file: 'e2e/contracts/inventory.yaml' },
        mock: 'e2e/mocks/inventory.feature',
      },
      {
        name: 'products',
        env: 'PRODUCTS_API_URL',
        contract: { repo: 'cvch29/ms-products-tbd', ref: 'v1.2.0', path: 'api/openapi.yaml' },
      },
    ]);
    expect(c.service.env).toEqual({ INVENTORY_TOKEN: 'e2e', TIMEOUT: '1500' });
  });

  it('accepted-statuses: códigos de negocio válidos para el fuzz', () => {
    expect(parseConfig('fuzz: { accepted-statuses: [409, 422] }', 'nodejs').fuzz.acceptedStatuses).toEqual([409, 422]);
    expect(() => parseConfig('fuzz: { accepted-statuses: [200] }', 'nodejs')).toThrow(/entre 400 y 599/);
    expect(parseConfig('', 'java').fuzz.excludeChecks).toEqual(['ignored_auth']);
    expect(parseConfig('fuzz: { exclude-checks: [] }', 'java').fuzz.excludeChecks).toEqual([]);
  });

  it.each([
    ['clave desconocida', 'fuzzz: {}', 'java', /claves no soportadas/],
    [
      'ref mutable',
      'dependencies: [{ name: a, env: A_URL, contract: { repo: o/r, ref: main, path: a.yaml } }]',
      'java',
      /ref/,
    ],
    ['ruta con ..', 'dependencies: [{ name: a, env: A_URL, contract: ../x.yaml }]', 'java', /relativa/],
    ['env inválido', 'dependencies: [{ name: a, env: a-url, contract: x.yaml }]', 'java', /env/],
    [
      'env repetido',
      'dependencies: [{ name: a, env: A, contract: x.yaml }, { name: b, env: A, contract: y.yaml }]',
      'java',
      /repetido/,
    ],
    ['mock que no es feature', 'dependencies: [{ name: a, env: A, contract: x.yaml, mock: m.js }]', 'java', /feature/],
    ['service en mobile', 'service: { start: x }', 'ios', /solo backend/],
    ['fuzz en mobile', 'fuzz: { enabled: true }', 'react-native', /solo backend/],
    ['karate en mobile', 'tests: { karate: e2e/features }', 'android', /tests.command/],
    ['modo inválido', 'fuzz: { mode: todo }', 'java', /mode/],
    ['health sin /', 'service: { health: health }', 'java', /empezar/],
    ['max-examples fuera de rango', 'fuzz: { max-examples: 0 }', 'java', /entre/],
  ])('rechaza %s', (_n, src, stack, rx) => {
    expect(() => parseConfig(src, stack as never)).toThrow(ConfigError);
    expect(() => parseConfig(src, stack as never)).toThrow(rx);
  });
});
