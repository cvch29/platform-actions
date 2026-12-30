import { parse } from 'yaml';

export const STACKS = ['nodejs', 'java', 'golang', 'android', 'ios', 'react-native'] as const;
export type Stack = (typeof STACKS)[number];
export const BACKEND_STACKS: readonly Stack[] = ['nodejs', 'java', 'golang'];
export const MODES = ['positive', 'negative', 'all'] as const;
export type Mode = (typeof MODES)[number];

export interface Contract {
  file?: string;
  repo?: string;
  ref?: string;
  path?: string;
}

export interface Dependency {
  name: string;
  env: string;
  contract: Contract;
  mock?: string;
}

export interface Config {
  service: {
    build?: string;
    start?: string;
    health?: string;
    timeoutSeconds: number;
    env: Record<string, string>;
  };
  dependencies: Dependency[];
  fuzz: {
    enabled: boolean;
    contract: string;
    maxExamples: number;
    mode: Mode;
    seed: number;
    headers: Record<string, string>;
    excludeChecks: string[];
    excludePaths: string[];
    acceptedStatuses: number[];
  };
  tests: {
    karate?: string;
    command?: string;
  };
}

export class ConfigError extends Error {}

const RX = {
  name: /^[a-z][a-z0-9-]{0,40}$/,
  env: /^[A-Z][A-Z0-9_]{0,63}$/,
  repo: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,
  ref: /^(v\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?|[0-9a-f]{40})$/,
  header: /^[A-Za-z0-9-]{1,64}$/,
  check: /^[a-z_]{1,64}$/,
};

type Obj = Record<string, unknown>;

function err(where: string, message: string): never {
  throw new ConfigError(`${where}: ${message}`);
}

function obj(v: unknown, where: string, keys: readonly string[]): Obj {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) err(where, 'debe ser un objeto');
  const unknown = Object.keys(v).filter((k) => !keys.includes(k));
  if (unknown.length) err(where, `claves no soportadas: ${unknown.join(', ')} (válidas: ${keys.join(', ')})`);
  return v as Obj;
}

function text(v: unknown, where: string, rx?: RegExp): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !v.trim()) err(where, 'debe ser texto no vacío');
  if (rx && !rx.test(v)) err(where, `valor inválido "${v}"`);
  return v;
}

function relPath(v: unknown, where: string): string | undefined {
  const p = text(v, where);
  if (p === undefined) return undefined;
  if (p.startsWith('/') || p.split(/[\\/]/).includes('..'))
    err(where, 'debe ser una ruta relativa al repositorio, sin ".."');
  return p;
}

function int(v: unknown, where: string, min: number, max: number, def: number): number {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) err(where, `entero entre ${min} y ${max}`);
  return v;
}

function bool(v: unknown, where: string, def: boolean): boolean {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'boolean') err(where, 'debe ser true o false');
  return v;
}

function strMap(v: unknown, where: string, keyRx: RegExp): Record<string, string> {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) err(where, 'debe ser un mapa clave: valor');
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (!keyRx.test(k)) err(where, `clave inválida "${k}"`);
    if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean')
      err(`${where}.${k}`, 'debe ser texto');
    out[k] = String(val);
  }
  return out;
}

function strList(v: unknown, where: string, rx?: RegExp): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) err(where, 'debe ser una lista');
  return v.map((x, i) => text(x, `${where}[${i}]`, rx) as string);
}

function statusList(v: unknown, where: string): number[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) err(where, 'debe ser una lista de códigos HTTP');
  return v.map((x, i) => int(x, `${where}[${i}]`, 400, 599, 0));
}

function contract(v: unknown, where: string): Contract {
  if (typeof v === 'string') return { file: relPath(v, where) };
  const o = obj(v, where, ['repo', 'ref', 'path']);
  const repo = text(o.repo, `${where}.repo`, RX.repo);
  const ref = text(o.ref, `${where}.ref`, RX.ref);
  const path = relPath(o.path, `${where}.path`);
  if (!repo || !ref || !path) err(where, 'ruta local o { repo, ref (tag vX.Y.Z o SHA), path }');
  return { repo, ref, path };
}

export const DEFAULT_CONFIGS = ['e2e/e2e.yaml', 'e2e/e2e.yml'];
export const DEFAULT_CONTRACTS = ['api/openapi.yaml', 'api/openapi.yml', 'api/openapi.json'];

export function pickExisting(candidates: readonly string[], exists: (path: string) => boolean): string | undefined {
  return candidates.find((c) => exists(c));
}

export function parseConfig(source: string, stack: Stack): Config {
  let raw: unknown;
  try {
    raw = parse(source);
  } catch (e) {
    err('e2e.yaml', `YAML inválido: ${(e as Error).message}`);
  }
  const root = obj(raw, 'e2e.yaml', ['service', 'dependencies', 'fuzz', 'tests']);
  const backend = BACKEND_STACKS.includes(stack);

  const s = obj(root.service, 'service', ['build', 'start', 'health', 'timeout-seconds', 'env']);
  if (!backend && Object.keys(s).length) err('service', `no aplica al stack ${stack} (solo backend)`);
  const health = text(s.health, 'service.health');
  if (health && !health.startsWith('/')) err('service.health', 'debe empezar con /');

  if (root.dependencies !== undefined && root.dependencies !== null && !Array.isArray(root.dependencies)) {
    err('dependencies', 'debe ser una lista');
  }
  const deps = ((root.dependencies as unknown[] | undefined) ?? []).map((d, i): Dependency => {
    const w = `dependencies[${i}]`;
    const o = obj(d, w, ['name', 'env', 'contract', 'mock']);
    const name = text(o.name, `${w}.name`, RX.name);
    const env = text(o.env, `${w}.env`, RX.env);
    if (!name || !env || o.contract === undefined) err(w, 'name, env y contract son obligatorios');
    const mock = relPath(o.mock, `${w}.mock`);
    if (mock && !mock.endsWith('.feature')) err(`${w}.mock`, 'debe ser un .feature de Karate');
    return { name, env, contract: contract(o.contract, `${w}.contract`), ...(mock ? { mock } : {}) };
  });
  const dup = (k: 'name' | 'env') => deps.map((d) => d[k]).find((v, i, a) => a.indexOf(v) !== i);
  if (dup('name')) err('dependencies', `name repetido: ${dup('name')}`);
  if (dup('env')) err('dependencies', `env repetido: ${dup('env')}`);

  const f = obj(root.fuzz, 'fuzz', [
    'enabled',
    'contract',
    'max-examples',
    'mode',
    'seed',
    'headers',
    'exclude-checks',
    'exclude-paths',
    'accepted-statuses',
  ]);
  const fuzzEnabled = bool(f.enabled, 'fuzz.enabled', backend);
  if (fuzzEnabled && !backend) err('fuzz', `no aplica al stack ${stack} (solo backend)`);
  const mode = text(f.mode, 'fuzz.mode') ?? 'positive';
  if (!(MODES as readonly string[]).includes(mode)) err('fuzz.mode', `debe ser ${MODES.join(' | ')}`);

  const t = obj(root.tests, 'tests', ['karate', 'command']);
  const karate = relPath(t.karate, 'tests.karate');
  if (karate && !backend) err('tests.karate', `no aplica al stack ${stack}: usar tests.command`);
  const command = text(t.command, 'tests.command');

  return {
    service: {
      ...(text(s.build, 'service.build') ? { build: s.build as string } : {}),
      ...(text(s.start, 'service.start') ? { start: s.start as string } : {}),
      ...(health ? { health } : {}),
      timeoutSeconds: int(s['timeout-seconds'], 'service.timeout-seconds', 5, 600, 120),
      env: strMap(s.env, 'service.env', RX.env),
    },
    dependencies: deps,
    fuzz: {
      enabled: fuzzEnabled,
      contract: relPath(f.contract, 'fuzz.contract') ?? 'api/openapi.yaml',
      maxExamples: int(f['max-examples'], 'fuzz.max-examples', 1, 1000, 25),
      mode: mode as Mode,
      seed: int(f.seed, 'fuzz.seed', 0, 2 ** 31 - 1, 42),
      headers: strMap(f.headers, 'fuzz.headers', RX.header),
      excludeChecks:
        f['exclude-checks'] === undefined
          ? ['ignored_auth']
          : strList(f['exclude-checks'], 'fuzz.exclude-checks', RX.check),
      excludePaths: strList(f['exclude-paths'], 'fuzz.exclude-paths'),
      acceptedStatuses: statusList(f['accepted-statuses'], 'fuzz.accepted-statuses'),
    },
    tests: { ...(karate ? { karate } : {}), ...(command ? { command } : {}) },
  };
}
