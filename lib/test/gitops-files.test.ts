import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
  addNamespace,
  appYaml,
  checkNamespace,
  checkQuota,
  ingressDomain,
  previewName,
  previewOf,
  previewValues,
  registryOf,
  setQuota,
} from '../src/gitops-files.js';

describe('gitops-files', () => {
  it('namespaces: agrega sin perder comentarios y rechaza reservados', () => {
    const out = addNamespace('# nota\nnamespaces:\n  - orders\n', 'pagos')!;
    expect(out).toContain('# nota');
    expect(parse(out)).toEqual({ namespaces: ['orders', 'pagos'] });
    expect(addNamespace(out, 'pagos')).toBeNull();
    for (const ns of ['kube-system', 'istio-ingress', 'argocd', 'default'])
      expect(() => checkNamespace(ns)).toThrow('reservado');
    expect(() => checkNamespace('pagos')).not.toThrow();
  });

  it('app.yml y preview', () => {
    expect(
      parse(
        appYaml({
          service: 'ms-a',
          namespace: 'a',
          team: 't',
          sourceRepo: 'r',
          sourceRevision: 'main',
          chartRevision: 'main',
        }),
      ).service,
    ).toBe('ms-a');
    expect(
      parse(
        appYaml({
          service: 'ms-a',
          namespace: 'a',
          team: 't',
          sourceRepo: 'r',
          sourceRevision: 'main',
          chartRevision: 'main',
          deployer: 'pending',
        }),
      ).deployer,
    ).toBe('pending');
    expect(previewName('ms-a', 12)).toBe('ms-a-pr-12');
    expect(previewOf('ms-a-pr-12')).toEqual({ service: 'ms-a', pr: 12 });
    expect(() => previewName('ms-'.padEnd(42, 'x'), 1)).toThrow('42');
    const v = parse(previewValues('ms-a-pr-1', 'ms-a', 'v1.0.0-dev.1', 'dev.x', 'acr.azurecr.io'));
    expect(v.image).toEqual({ name: 'ms-a', tag: 'v1.0.0-dev.1' });
    expect(v.ingress.host).toBe('ms-a-pr-1.dev.x');
    expect(ingressDomain(previewValues('n', 's', 't', 'dev.x', 'acr.azurecr.io'))).toBe('dev.x');
  });

  it('cuotas', () => {
    const out = setQuota('namespaces:\n  orders: { cpu: "4", memory: 8Gi, pods: 20 }\n', 'pagos', {
      cpu: '2',
      memory: '4Gi',
      pods: 10,
    });
    expect(Object.keys(parse(out).namespaces)).toEqual(['orders', 'pagos']);
    expect(parse(setQuota('', 'x', { cpu: '1', memory: '1Gi', pods: 1 })).namespaces.x.pods).toBe(1);
    const max = { cpu: 64, memoryGi: 256, pods: 200 };
    expect(() => checkQuota({ cpu: '500m', memory: '4Gi', pods: 5 }, max)).toThrow('cpu');
    expect(() => checkQuota({ cpu: '2', memory: '999Gi', pods: 5 }, max)).toThrow('memory');
  });
});

describe('registryOf', () => {
  it('lee platform.registry del values del servicio', () => {
    expect(registryOf('platform:\n  registry: acrx.azurecr.io\n')).toBe('acrx.azurecr.io');
    expect(registryOf('image:\n  tag: v1.0.0\n')).toBeNull();
    expect(registryOf(previewValues('n', 's', 't', 'dev.x', 'acr.azurecr.io'))).toBe('acr.azurecr.io');
  });
});
