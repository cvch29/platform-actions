import { parse } from 'yaml';

import { fail } from '@platform-actions/lib/action';

export const ENVIRONMENTS = ['pr', 'desarrollo', 'calidad', 'produccion'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export interface Rule {
  task: string;
  environments: string[];
  verticales?: string[];
  repos?: string[];
}
export interface Defaults {
  pr?: string;
  build?: string;
}
export interface Stack {
  default: Defaults;
  tasks: Rule[];
}
export interface Request {
  task: string;
  environment: Environment;
  vertical: string;
  repo: string;
}

type Dict = Record<string, unknown>;

const NAME = /^[A-Za-z0-9_.-]+$/;
const TASK = /^[A-Za-z0-9:._=,/ -]+$/;

function dict(value: unknown, where: string, keys?: string[]): Dict {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(`allowlist.yml: ${where} debe ser un mapa`);
  const unknown = keys && Object.keys(value).filter((k) => !keys.includes(k));
  if (unknown?.length) fail(`allowlist.yml: ${where} tiene claves no válidas: ${unknown.join(', ')}`);
  return value as Dict;
}

function names(value: unknown, where: string, allowed?: readonly string[]): string[] {
  if (!Array.isArray(value) || !value.length) fail(`allowlist.yml: ${where} debe ser una lista con al menos un valor`);
  for (const v of value)
    if (typeof v !== 'string' || !NAME.test(v) || (allowed && !allowed.includes(v)))
      fail(`allowlist.yml: ${where} tiene un valor no válido: ${String(v)}`);
  return value as string[];
}

function command(value: unknown, where: string): string {
  if (typeof value !== 'string' || !TASK.test(value)) fail(`allowlist.yml: ${where} no es un task válido`);
  return normalize(value);
}

export const normalize = (task: string) => task.trim().replace(/ +/g, ' ');

export function parseAllowlist(text: string): Record<string, Stack> {
  const root = dict(parse(text), 'el archivo', ['apiVersion', 'stacks']);
  if (root.apiVersion !== 'platform/v1') fail('allowlist.yml: apiVersion debe ser platform/v1');
  const stacks: Record<string, Stack> = {};
  for (const [name, raw] of Object.entries(dict(root.stacks, 'stacks'))) {
    const s = dict(raw, name, ['default', 'tasks']);
    if (!Array.isArray(s.tasks) || !s.tasks.length) fail(`allowlist.yml: ${name}.tasks debe tener al menos un task`);
    const d = dict(s.default, `${name}.default`, ['pr', 'build']);
    stacks[name] = {
      default: {
        ...('pr' in d && { pr: command(d.pr, `${name}.default.pr`) }),
        ...('build' in d && { build: command(d.build, `${name}.default.build`) }),
      },
      tasks: s.tasks.map((item, i) => {
        const where = `${name}.tasks[${i}]`;
        const r = dict(item, where, ['task', 'environments', 'verticales', 'repos']);
        return {
          task: command(r.task, `${where}.task`),
          environments: names(r.environments, `${where}.environments`, ENVIRONMENTS),
          ...('verticales' in r && { verticales: names(r.verticales, `${where}.verticales`) }),
          ...('repos' in r && { repos: names(r.repos, `${where}.repos`) }),
        };
      }),
    };
  }
  return stacks;
}

export const defaultTask = (stack: Stack, environment: Environment) =>
  (environment === 'pr' ? stack.default.pr : stack.default.build) ?? '';

export function rejection(rules: Rule[], req: Request): string | null {
  const same = rules.filter((r) => r.task === req.task);
  if (!same.length) return 'no está en la lista';
  const reasons = same.map((r) => {
    if (!r.environments.includes(req.environment))
      return `no está permitido en ${req.environment} (solo ${r.environments.join(', ')})`;
    if (r.verticales && !r.verticales.includes(req.vertical))
      return `no está permitido para ${req.vertical ? `la vertical ${req.vertical}` : 'un repo sin custom property cp_vertical'} (solo ${r.verticales.join(', ')})`;
    if (r.repos && !r.repos.includes(req.repo)) return `no está permitido para el repo ${req.repo}`;
    return null;
  });
  return reasons.includes(null) ? null : reasons.join('; ');
}
