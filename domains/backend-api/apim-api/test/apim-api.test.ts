import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkPolicy, loadBundle, operations, parseConfig } from '../src/config.js';
import { obsolete, plan, releaseId, revisionsFrom } from '../src/revisions.js';
import { judge, probes } from '../src/smoke.js';

const config = {
  name: 'orders',
  displayName: 'Orders API',
  path: 'orders',
  products: ['internal'],
  backends: {
    dev: 'http://ms-orders.orders.svc.cluster.local:8080',
    qa: 'https://orders.qa.corp',
    prod: 'https://orders.corp/',
  },
};
const spec = {
  openapi: '3.0.3',
  info: { title: 'Orders', version: '1.0.0' },
  paths: {
    '/api/v1/orders': { get: { operationId: 'listOrders' }, post: { operationId: 'createOrder' } },
    '/api/v1/orders/{id}': { parameters: [], get: { operationId: 'getOrder' } },
  },
};
const policy = (inbound = '<base />') =>
  `<policies><inbound>${inbound}</inbound><backend><base /></backend><outbound><base /></outbound><on-error><base /></on-error></policies>`;

describe('api.yml', () => {
  it('normaliza la configuración', () => {
    const c = parseConfig(config);
    expect(c).toMatchObject({ spec: 'openapi.yml', subscriptionRequired: true, description: '' });
    expect(c.backends.prod).toBe('https://orders.corp');
  });

  it('rechaza configuraciones inválidas', () => {
    expect(() => parseConfig({ ...config, name: 'Orders' })).toThrow('name');
    expect(() => parseConfig({ ...config, path: '/orders' })).toThrow('path');
    expect(() => parseConfig({ ...config, products: [] })).toThrow('products');
    expect(() => parseConfig({ ...config, spec: '../otro.yaml' })).toThrow('spec');
    expect(() => parseConfig({ ...config, extra: 1 })).toThrow('extra');
    expect(() => parseConfig({ ...config, subscriptionRequired: 'si' })).toThrow('subscriptionRequired');
    expect(() => parseConfig({ ...config, backends: { ...config.backends, qa: 'http://orders.qa.corp' } })).toThrow(
      'backends.qa',
    );
    expect(() => parseConfig({ ...config, backends: { ...config.backends, stg: 'https://x.corp' } })).toThrow('stg');
  });
});

describe('contrato y políticas', () => {
  it('lista las operaciones', () => {
    expect(operations(spec)).toEqual([
      { method: 'GET', path: '/api/v1/orders', operationId: 'listOrders' },
      { method: 'POST', path: '/api/v1/orders', operationId: 'createOrder' },
      { method: 'GET', path: '/api/v1/orders/{id}', operationId: 'getOrder' },
    ]);
    expect(() => operations({ ...spec, openapi: '2.0' })).toThrow('OpenAPI 3');
    expect(() => operations({ ...spec, paths: { '/a': { get: {} } } })).toThrow('operationId');
    expect(() =>
      operations({ ...spec, paths: { '/a': { get: { operationId: 'x' } }, '/b': { get: { operationId: 'x' } } } }),
    ).toThrow('repetido');
  });

  it('exige <base /> en las cuatro secciones', () => {
    expect(checkPolicy(policy('<base /><rate-limit calls="10" renewal-period="60" />'), 'p.xml')).toContain(
      'rate-limit',
    );
    expect(() => checkPolicy(policy('<rate-limit calls="10" renewal-period="60" />'), 'p.xml')).toThrow('inbound');
    expect(() => checkPolicy(policy('<!-- <base /> -->'), 'p.xml')).toThrow('inbound');
    expect(() => checkPolicy('<other />', 'p.xml')).toThrow('<policies>');
  });

  it('carga la carpeta de la API', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apim-'));
    writeFileSync(join(dir, 'api.yml'), JSON.stringify(config));
    writeFileSync(join(dir, 'openapi.yml'), JSON.stringify(spec));
    writeFileSync(join(dir, 'policy.xml'), policy());
    mkdirSync(join(dir, 'operations'));
    writeFileSync(join(dir, 'operations', 'createOrder.xml'), policy());
    const b = loadBundle(dir);
    expect(b.specFormat).toBe('openapi');
    expect(b.operationPolicies.map((p) => p.operation.method)).toEqual(['POST']);
    writeFileSync(join(dir, 'operations', 'deleteOrder.xml'), policy());
    expect(() => loadBundle(dir)).toThrow('deleteOrder');
  });

  it('rechaza api.yaml y un contrato .yaml', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apim-'));
    writeFileSync(join(dir, 'api.yaml'), JSON.stringify(config));
    expect(() => loadBundle(dir)).toThrow('api.yml');
    expect(() => parseConfig({ ...config, spec: 'openapi.yaml' })).toThrow('.yml o .json');
  });
});

describe('revisiones', () => {
  const revs = revisionsFrom([
    { apiRevision: '1', description: 'v1.0.0', isCurrent: false },
    { apiRevision: '2', description: 'v1.1.0', isCurrent: false },
    { apiRevision: '3', description: 'v1.2.0', isCurrent: true },
  ]);

  it('decide qué hacer con la versión', () => {
    expect(plan(false, [], 'v1.0.0')).toEqual({ action: 'create-api', revision: 1 });
    expect(plan(true, revs, 'v1.2.0')).toEqual({ action: 'skip', revision: 3 });
    expect(plan(true, revs, 'v1.1.0')).toEqual({ action: 'release', revision: 2 });
    expect(plan(true, revs, 'v1.3.0')).toEqual({ action: 'create', revision: 4 });
  });

  it('conserva solo las últimas revisiones no actuales', () => {
    expect(obsolete(revs, 1)).toEqual([1]);
    expect(obsolete(revs, 10)).toEqual([]);
  });

  it('arma un id de release válido', () => {
    expect(releaseId(4, 'v1.3.0-rc.2')).toBe('r4-v1-3-0-rc-2');
  });
});

describe('smoke', () => {
  it('prueba solo GET sin parámetros de ruta', () => {
    expect(probes('https://apim.corp/orders/', operations(spec))).toEqual([
      { operationId: 'listOrders', url: 'https://apim.corp/orders/api/v1/orders' },
    ]);
  });

  it('evalúa la respuesta del gateway', () => {
    expect(judge(401, true)).toMatchObject({ ok: true });
    expect(judge(200, true)).toMatchObject({ ok: false, retry: false });
    expect(judge(404, true)).toMatchObject({ ok: false, retry: true });
    expect(judge(503, false)).toMatchObject({ ok: false, retry: true });
    expect(judge(200, false)).toMatchObject({ ok: true });
    expect(judge(403, false)).toMatchObject({ ok: true });
  });
});
