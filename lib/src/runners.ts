import { parse } from 'yaml';

import { fail } from './action.js';
import { describeMatch, mostSpecific, PROP, type Match } from './rules.js';

export const RUNNER_KINDS = ['linux', 'macos'] as const;
export type RunnerKind = (typeof RUNNER_KINDS)[number];
const LABEL = /^[A-Za-z0-9._-]{1,60}$/;

type Labels = Partial<Record<RunnerKind, string>>;

export interface RunnerCatalog {
  defaults: Record<RunnerKind, string>;
  rules: (Labels & { match: Match })[];
  repos: Record<string, Labels>;
}

function labels(obj: Record<string, unknown>, where: string, file: string): Labels {
  const out: Labels = {};
  for (const kind of RUNNER_KINDS) {
    const v = obj[kind];
    if (v === undefined) continue;
    if (typeof v !== 'string' || !LABEL.test(v)) fail(`${file}: ${where}.${kind} inválido (una etiqueta de runner)`);
    out[kind] = v;
  }
  for (const k of Object.keys(obj))
    if (k !== 'match' && !(RUNNER_KINDS as readonly string[]).includes(k))
      fail(`${file}: ${where}.${k} no es un tipo de runner (${RUNNER_KINDS.join(' | ')})`);
  return out;
}

export function parseRunnerCatalog(text: string, file = 'runners.yml'): RunnerCatalog {
  const doc = parse(text, { schema: 'failsafe' }) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') fail(`${file}: vacío o inválido`);
  const defaults = labels((doc.defaults ?? {}) as Record<string, unknown>, 'defaults', file);
  for (const kind of RUNNER_KINDS) if (!defaults[kind]) fail(`${file}: falta defaults.${kind}`);
  const rules = ((doc.rules ?? []) as unknown[]).map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const match = o.match as Record<string, unknown> | undefined;
    if (!match || typeof match !== 'object' || Array.isArray(match) || !Object.keys(match).length)
      fail(`${file}: rules[${i}].match debe tener al menos una propiedad`);
    for (const [p, v] of Object.entries(match))
      if (!PROP.test(p) || typeof v !== 'string' || !v) fail(`${file}: rules[${i}].match.${p} inválido`);
    const l = labels(o, `rules[${i}]`, file);
    if (!Object.keys(l).length) fail(`${file}: rules[${i}] no define ningún runner`);
    return { ...l, match: match as Match };
  });
  const repos = Object.fromEntries(
    Object.entries((doc.repos ?? {}) as Record<string, unknown>).map(([repo, v]) => [
      repo,
      labels((v ?? {}) as Record<string, unknown>, `repos.${repo}`, file),
    ]),
  );
  return { defaults: defaults as Record<RunnerKind, string>, rules, repos };
}

export function resolveRunners(
  catalog: RunnerCatalog,
  repo: string,
  props: Record<string, unknown>,
): Record<RunnerKind, { label: string; reason: string }> {
  const out = {} as Record<RunnerKind, { label: string; reason: string }>;
  for (const kind of RUNNER_KINDS) {
    const fixed = catalog.repos[repo]?.[kind];
    if (fixed) {
      out[kind] = { label: fixed, reason: `repos.${repo}` };
      continue;
    }
    const best = mostSpecific(
      catalog.rules.filter((r) => r[kind]),
      props,
    );
    const values = [...new Set(best.map((b) => b[kind]!))];
    if (values.length > 1)
      fail(
        `runners.yml: reglas ambiguas de ${kind} para ${repo}: ${values.join(', ')} (agrega una excepción en repos)`,
      );
    out[kind] = best.length
      ? { label: values[0]!, reason: describeMatch(best[0]!.match) }
      : { label: catalog.defaults[kind], reason: 'defaults' };
  }
  return out;
}
