import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { defaultTask, ENVIRONMENTS, parseAllowlist, rejection, type Request } from '../src/allowlist.js';

const STD = ':app:bundleRelease :app:assembleRelease';
const BANCA = ':app:bundleBancaRelease :app:assembleBancaRelease';
const yml = (rule: string) => `
apiVersion: platform/v1
stacks:
  android:
    default: {pr: "lint", build: "${STD}"}
    tasks:
      - ${rule}
`;
const req = (over: Partial<Request> = {}): Request => ({
  task: BANCA,
  environment: 'calidad',
  tribu: 'canales',
  repo: 'app-banca',
  ...over,
});
const rules = parseAllowlist(
  yml(`{task: "${BANCA}", environments: [desarrollo, calidad], tribus: [canales], repos: [app-banca]}`),
).android!.tasks;

describe('allowlist.yml', () => {
  it('es válida y permite el task por defecto en todos los ambientes', () => {
    const stacks = parseAllowlist(readFileSync(new URL('../allowlist.yml', import.meta.url), 'utf8'));
    for (const stack of Object.values(stacks)) {
      expect(stack.default.pr).toBeTruthy();
      for (const environment of ENVIRONMENTS) {
        const task = defaultTask(stack, environment);
        if (task) expect(rejection(stack.tasks, req({ task, environment, tribu: '', repo: 'x' }))).toBeNull();
      }
    }
  });
  it('el task de PR no sirve para compilar ni al revés', () => {
    const { android } = parseAllowlist(readFileSync(new URL('../allowlist.yml', import.meta.url), 'utf8'));
    expect(rejection(android!.tasks, req({ task: android!.default.pr!, environment: 'produccion' }))).toMatch(
      /solo pr/,
    );
    expect(rejection(android!.tasks, req({ task: android!.default.build!, environment: 'pr' }))).toMatch(/en pr/);
  });
  it.each([
    ['clave mal escrita', `{task: "${STD}", environments: [calidad], tribu: [canales]}`],
    ['sin environments', `{task: "${STD}"}`],
    ['ambiente desconocido', `{task: "${STD}", environments: [prod]}`],
    ['lista de tribus vacía', `{task: "${STD}", environments: [calidad], tribus: []}`],
    ['default sin separar', `{task: "${STD}", environments: [calidad], default: x}`],
    ['caracteres de shell', `{task: "package; id", environments: [calidad]}`],
  ])('rechaza la lista: %s', (_, rule) => {
    expect(() => parseAllowlist(yml(rule))).toThrow(/allowlist\.yml/);
  });
});

describe('rejection', () => {
  it('permite cuando coinciden task, ambiente, tribu y repo', () => expect(rejection(rules, req())).toBeNull());
  it.each([
    ['task', req({ task: `${BANCA} -x test` }), /no está en la lista/],
    ['ambiente', req({ environment: 'produccion' }), /no está permitido en produccion/],
    ['tribu', req({ tribu: 'creditos' }), /la tribu creditos/],
    ['tribu vacía', req({ tribu: '' }), /sin custom property tribu/],
    ['repo', req({ repo: 'app-otra' }), /el repo app-otra/],
  ])('rechaza por %s', (_, r, message) => expect(rejection(rules, r)).toMatch(message));
  it('permite si alguna de varias reglas del mismo task coincide', () => {
    const more = [...rules, { task: BANCA, environments: ['produccion'], tribus: ['creditos'] }];
    expect(rejection(more, req({ environment: 'produccion', tribu: 'creditos' }))).toBeNull();
    expect(rejection(more, req({ environment: 'produccion' }))).toMatch(/tribu canales/);
  });
});
