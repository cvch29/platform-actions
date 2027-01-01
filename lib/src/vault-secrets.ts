import { parse } from 'yaml';

import { fail } from './action.js';
import type { GitHub } from './github.js';
import { describeMatch, mostSpecific, PROP } from './rules.js';

export const VAULT_ENVS = ['DEV', 'QA', 'PROD'] as const;
const KEY = /^[A-Z0-9]{1,10}$/;

export interface VaultRule {
  key: string;
  match: Record<string, string>;
}

export interface VaultCatalog {
  rules: VaultRule[];
  repos: Record<string, string>;
}

export function parseVaultCatalog(text: string, file = 'vault-approles.yml'): VaultCatalog {
  const doc = parse(text, { schema: 'failsafe' }) as { rules?: unknown; repos?: unknown } | null;
  if (!doc || typeof doc !== 'object') fail(`${file}: vacío o inválido`);
  if (!Array.isArray(doc.rules)) fail(`${file}: falta la lista rules`);
  const rules = doc.rules.map((r: unknown, i: number): VaultRule => {
    const { key, match } = (r ?? {}) as { key?: unknown; match?: unknown };
    if (typeof key !== 'string' || !KEY.test(key))
      fail(`${file}: rules[${i}].key inválida (mayúsculas y dígitos, 1-10)`);
    if (!match || typeof match !== 'object' || Array.isArray(match) || !Object.keys(match).length)
      fail(`${file}: rules[${i}].match debe tener al menos una custom property`);
    for (const [p, v] of Object.entries(match))
      if (!PROP.test(p) || typeof v !== 'string' || !v) fail(`${file}: rules[${i}].match.${p} inválido`);
    return { key, match: match as Record<string, string> };
  });
  const repos = (doc.repos ?? {}) as Record<string, unknown>;
  if (typeof repos !== 'object' || Array.isArray(repos)) fail(`${file}: repos debe ser un mapa repo: clave`);
  for (const [repo, key] of Object.entries(repos))
    if (typeof key !== 'string' || !KEY.test(key)) fail(`${file}: repos.${repo} clave inválida`);
  return { rules, repos: repos as Record<string, string> };
}

export function resolveVaultKey(
  catalog: VaultCatalog,
  repo: string,
  props: Record<string, unknown>,
): { key: string; reason: string } | { error: string } {
  const fixed = catalog.repos[repo];
  if (fixed) return { key: fixed, reason: `repos.${repo}` };
  const best = mostSpecific(catalog.rules, props);
  if (!best.length) return { error: `ninguna regla de vault-approles.yml aplica a ${repo}` };
  const keys = [...new Set(best.map((b) => b.key))];
  if (keys.length > 1)
    return { error: `reglas ambiguas para ${repo}: ${keys.join(', ')} (agrega una excepción en repos)` };
  const reason = describeMatch(best[0]!.match);
  return { key: keys[0]!, reason };
}

export const vaultSecretNames = (key: string): string[] =>
  VAULT_ENVS.flatMap((env) => [`${env}_${key}_VAULT_ROLE_ID`, `${env}_${key}_VAULT_SECRET_ID`]);

export async function orgSecretNames(gh: GitHub, org: string): Promise<Map<string, string>> {
  const list = await gh.paginate(gh.rest.actions.listOrgSecrets, { org, per_page: 100 });
  return new Map(list.map((s) => [s.name, s.visibility]));
}
