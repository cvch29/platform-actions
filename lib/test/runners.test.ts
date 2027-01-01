import { describe, expect, it } from 'vitest';

import { parseRunnerCatalog, resolveRunners } from '../src/runners.js';

const CATALOG = `
defaults:
  linux: ubuntu-24.04
  macos: macos-15
rules:
  - match:
      cp_vertical: tribu-canales-digitales
    linux: arc-cd
  - match:
      cp_vertical: tribu-canales-digitales
      environment: prod
    linux: arc-cd-prod
  - match:
      cp_technology: ios
    macos: macos-15-xlarge
repos:
  ms-legacy:
    linux: arc-legacy
`;

describe('runners', () => {
  const c = parseRunnerCatalog(CATALOG);

  it('defaults sin reglas', () => {
    expect(resolveRunners(c, 'ms-x', { cp_vertical: 'coe-cloud' })).toEqual({
      linux: { label: 'ubuntu-24.04', reason: 'defaults' },
      macos: { label: 'macos-15', reason: 'defaults' },
    });
  });

  it('regla más específica por tipo de runner, con environment', () => {
    const r = resolveRunners(c, 'app-a', {
      cp_vertical: 'tribu-canales-digitales',
      cp_technology: 'ios',
      environment: 'prod',
    });
    expect(r.linux.label).toBe('arc-cd-prod');
    expect(r.macos.label).toBe('macos-15-xlarge');
    expect(resolveRunners(c, 'ms-b', { cp_vertical: 'tribu-canales-digitales', environment: 'dev' }).linux.label).toBe(
      'arc-cd',
    );
  });

  it('excepción por repo solo para el tipo que define', () => {
    const r = resolveRunners(c, 'ms-legacy', { cp_vertical: 'tribu-canales-digitales' });
    expect(r.linux).toEqual({ label: 'arc-legacy', reason: 'repos.ms-legacy' });
    expect(r.macos.label).toBe('macos-15');
  });

  it('ambiguo falla', () => {
    const c2 = parseRunnerCatalog(`
defaults: {linux: ubuntu-24.04, macos: macos-15}
rules:
  - {match: {cp_vertical: a}, linux: r1}
  - {match: {cp_technology: java}, linux: r2}
`);
    expect(() => resolveRunners(c2, 'ms-z', { cp_vertical: 'a', cp_technology: 'java' })).toThrow('ambiguas');
  });

  it('valida el catálogo', () => {
    expect(() => parseRunnerCatalog('defaults: {linux: ubuntu-24.04}\n')).toThrow('defaults.macos');
    expect(() => parseRunnerCatalog('defaults: {linux: a, macos: b}\nrules:\n  - {match: {x: y}}\n')).toThrow(
      'ningún runner',
    );
    expect(() =>
      parseRunnerCatalog('defaults: {linux: a, macos: b}\nrules:\n  - {match: {x: y}, windows: w}\n'),
    ).toThrow('no es un tipo');
    expect(() => parseRunnerCatalog('defaults: {linux: "a b", macos: b}\n')).toThrow('inválido');
  });
});
