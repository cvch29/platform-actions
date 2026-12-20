import conventional from '@commitlint/config-conventional';
import type lint from '@commitlint/lint';
import type { QualifiedRules } from '@commitlint/types';
import createPreset from 'conventional-changelog-conventionalcommits';
import { parse } from 'yaml';

export const CONVENTIONAL = '@commitlint/config-conventional';

export const PLATFORM_CONFIG = new URL('../commitlint.yml', import.meta.url);

export const REPO_CONFIG = /^(\.commitlintrc(\.(ya?ml|json|[cm]?js|ts))?|commitlint\.config\.([cm]?js|ts))$/;

export interface RepoConfig {
  extends?: string | string[];
  rules?: Record<string, unknown>;
  ignores?: unknown;
  defaultIgnores?: boolean;
  parserPreset?: unknown;
}

export function resolveRules(text: string): { rules: QualifiedRules; defaultIgnores: boolean } {
  const cfg = (parse(text) ?? {}) as RepoConfig;
  const ext = cfg.extends === undefined ? [] : Array.isArray(cfg.extends) ? cfg.extends : [cfg.extends];
  const unsupported = ext.filter((e) => e !== CONVENTIONAL);
  if (unsupported.length) throw new Error(`extends no soportado: ${unsupported.join(', ')} (solo ${CONVENTIONAL})`);
  if (cfg.parserPreset !== undefined)
    throw new Error('parserPreset propio no soportado: se usa el de Conventional Commits');
  if (cfg.ignores !== undefined) throw new Error('ignores (funciones) no soportado en configuración YAML/JSON');
  const base = ext.length ? (conventional.rules as QualifiedRules) : {};
  return { rules: { ...base, ...(cfg.rules as QualifiedRules) }, defaultIgnores: cfg.defaultIgnores ?? true };
}

type ParserOpts = NonNullable<NonNullable<Parameters<typeof lint>[2]>['parserOpts']>;

export async function conventionalParser(): Promise<ParserOpts> {
  return ((await createPreset()) as { parser: ParserOpts }).parser;
}
