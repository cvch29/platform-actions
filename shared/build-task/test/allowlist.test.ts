import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { defaultTask, ENVIRONMENTS, parseAllowlist, rejection, type Request } from '../src/allowlist.js';
import { certifiedTask } from '../src/certified.js';
import { lint } from '../src/lint.js';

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
  vertical: 'canales',
  repo: 'app-banca',
  ...over,
});
const rules = parseAllowlist(
  yml(`{task: "${BANCA}", environments: [desarrollo, calidad], verticales: [canales], repos: [app-banca]}`),
).android!.tasks;

describe('allowlist.yml', () => {
  it('es válida y permite el task por defecto en todos los ambientes', () => {
    const stacks = parseAllowlist(readFileSync(new URL('../allowlist.yml', import.meta.url), 'utf8'));
    for (const stack of Object.values(stacks)) {
      expect(stack.default.pr).toBeTruthy();
      for (const environment of ENVIRONMENTS) {
        const task = defaultTask(stack, environment);
        if (task) expect(rejection(stack.tasks, req({ task, environment, vertical: '', repo: 'x' }))).toBeNull();
      }
    }
  });
  it('no tiene problemas de formato, alcance ni reglas repetidas', () =>
    expect(lint(parseAllowlist(readFileSync(new URL('../allowlist.yml', import.meta.url), 'utf8')))).toEqual([]));
  it('el task de PR no sirve para compilar ni al revés', () => {
    const { android } = parseAllowlist(readFileSync(new URL('../allowlist.yml', import.meta.url), 'utf8'));
    expect(rejection(android!.tasks, req({ task: android!.default.pr!, environment: 'produccion' }))).toMatch(
      /solo pr/,
    );
    expect(rejection(android!.tasks, req({ task: android!.default.build!, environment: 'pr' }))).toMatch(/en pr/);
  });
  it.each([
    ['clave mal escrita', `{task: "${STD}", environments: [calidad], vertical: [canales]}`],
    ['sin environments', `{task: "${STD}"}`],
    ['ambiente desconocido', `{task: "${STD}", environments: [prod]}`],
    ['lista de verticales vacía', `{task: "${STD}", environments: [calidad], verticales: []}`],
    ['default sin separar', `{task: "${STD}", environments: [calidad], default: x}`],
    ['caracteres de shell', `{task: "package; id", environments: [calidad]}`],
  ])('rechaza la lista: %s', (_, rule) => {
    expect(() => parseAllowlist(yml(rule))).toThrow(/allowlist\.yml/);
  });
});

describe('rejection', () => {
  it('permite cuando coinciden task, ambiente, vertical y repo', () => expect(rejection(rules, req())).toBeNull());
  it.each([
    ['task', req({ task: `${BANCA} -x test` }), /no está en la lista/],
    ['ambiente', req({ environment: 'produccion' }), /no está permitido en produccion/],
    ['vertical', req({ vertical: 'creditos' }), /la vertical creditos/],
    ['vertical vacía', req({ vertical: '' }), /sin custom property cp_vertical/],
    ['repo', req({ repo: 'app-otra' }), /el repo app-otra/],
  ])('rechaza por %s', (_, r, message) => expect(rejection(rules, r)).toMatch(message));
  it('permite si alguna de varias reglas del mismo task coincide', () => {
    const more = [...rules, { task: BANCA, environments: ['produccion'], verticales: ['creditos'] }];
    expect(rejection(more, req({ environment: 'produccion', vertical: 'creditos' }))).toBeNull();
    expect(rejection(more, req({ environment: 'produccion' }))).toMatch(/vertical canales/);
  });
});

describe('lint de librerías móviles', () => {
  const lib = (stack: string, task: string) =>
    lint({ [stack]: { default: { pr: task }, tasks: [{ task, environments: ['pr'] }] } }).join();
  it('android-library acepta tasks de raíz o de módulo y no build', () => {
    expect(lib('android-library', 'lintDebug testDebugUnitTest assembleRelease')).toBe('');
    expect(lib('android-library', ':pagos:lintDebug :pagos:testDebugUnitTest')).toBe('');
    expect(lib('android-library', 'clean; rm -rf /')).toMatch(/formato no válido/);
    expect(
      lint({
        'android-library': { default: {}, tasks: [{ task: 'assembleRelease', environments: ['desarrollo'] }] },
      }).join(),
    ).toMatch(/no usa task en desarrollo/);
  });
  it('ios-library solo acepta test con un scheme', () => {
    expect(lib('ios-library', 'test -scheme PagosKit')).toBe('');
    expect(lib('ios-library', 'archive -scheme PagosKit')).toMatch(/formato no válido/);
  });
});

describe('lint', () => {
  const problems = (...rules: string[]) => lint(parseAllowlist(yml(rules.join('\n      - ')))).join('\n');
  const both = 'environments: [calidad, produccion]';
  it('acepta un flavor limitado a una vertical', () =>
    expect(problems(`{task: "${BANCA}", ${both}, verticales: [canales]}`)).toBe(''));
  it.each([
    ['sin dos puntos inicial', [`{task: "lintDebug", environments: [pr]}`], /formato no válido para pr/],
    [
      'release con flavors distintos',
      [`{task: ":app:bundleARelease :app:assembleBRelease", ${both}}`],
      /formato no válido/,
    ],
    ['calidad sin produccion', [`{task: "${STD}", environments: [calidad]}`], /está en calidad y no en produccion/],
    ['produccion sin calidad', [`{task: "${STD}", environments: [produccion]}`], /está en produccion y no en calidad/],
    [
      'calidad y produccion en verticales distintas',
      [
        `{task: "${STD}", environments: [calidad], verticales: [canales]}`,
        `{task: "${STD}", environments: [produccion], verticales: [creditos]}`,
      ],
      /está en calidad y no en produccion/,
    ],
    ['regla duplicada', [`{task: "${STD}", ${both}}`, `{task: "${STD}", ${both}}`], /tasks\[1\].*repetido/],
    [
      'regla cubierta por otra general',
      [`{task: "${STD}", ${both}, verticales: [canales]}`, `{task: "${STD}", ${both}}`],
      /tasks\[0\].*repetido/,
    ],
  ])('avisa: %s', (_, rules, message) => expect(problems(...rules)).toMatch(message));
  it('acepta calidad y produccion en reglas separadas de la misma vertical', () =>
    expect(
      problems(
        `{task: "${STD}", environments: [calidad], verticales: [canales]}`,
        `{task: "${STD}", environments: [produccion], verticales: [canales]}`,
      ),
    ).toBe(''));
  it('avisa si el stack no compila con task', () =>
    expect(
      lint({ python: { default: { pr: 'pytest' }, tasks: [{ task: 'pytest', environments: ['desarrollo'] }] } }).join(),
    ).toMatch(/python no usa task en desarrollo/));
});

describe('certifiedTask', () => {
  const file = 'build-info-ms.json';
  it('lee y normaliza el task del rc', () =>
    expect(certifiedTask('{"buildTask":"clean  verify "}', file)).toBe('clean verify'));
  it.each([[null], ['{"platform":"android"}']])('sin registro devuelve null: %s', (text) =>
    expect(certifiedTask(text, file)).toBeNull(),
  );
  it.each([['no json'], ['{"buildTask":""}'], ['{"buildTask":5}']])('falla si está dañado: %s', (text) =>
    expect(() => certifiedTask(text, file)).toThrow(/build-info-ms\.json/),
  );
});
