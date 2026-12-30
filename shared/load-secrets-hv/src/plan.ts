import { parse } from 'yaml';

import { checkEnv, checkOutput, type SecretOutput } from '@platform-actions/lib/secrets';

export interface HvSecret {
  env: string;
  key: string;
  path?: string;
  output?: SecretOutput;
}

export interface HvFile {
  apiVersion?: string;
  type?: string;
  vault?: { path?: string };
  secrets?: HvSecret[];
}

export interface HvGroup {
  path: string;
  secrets: HvSecret[];
}

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

export function parseHvFile(text: string, file: string): HvFile {
  const doc = (parse(text) ?? {}) as unknown;
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new Error(`${file}: el YAML debe ser un objeto`);
  const cfg = doc as HvFile;
  if (cfg.apiVersion !== undefined && cfg.apiVersion !== 'platform/v1')
    throw new Error(`${file}: apiVersion ${cfg.apiVersion} no soportada (platform/v1)`);
  if (cfg.secrets !== undefined && !Array.isArray(cfg.secrets)) throw new Error(`${file}: secrets debe ser una lista`);
  return cfg;
}

export function checkPath(path: unknown, where: string): string {
  if (typeof path !== 'string' || !path.split('/').every((s) => SEGMENT.test(s) && s !== '..'))
    throw new Error(`${where}: path de Vault inválido: ${String(path)}`);
  return path;
}

export function plan(files: { file: string; config: HvFile }[]): HvGroup[] {
  let inherited = '';
  const winners = new Map<string, { path: string; secret: HvSecret }>();
  for (const { file, config } of files) {
    if (config.vault?.path !== undefined) inherited = checkPath(config.vault.path, `${file}: vault.path`);
    for (const s of config.secrets ?? []) {
      if (!s || typeof s !== 'object')
        throw new Error(`${file}: cada secreto debe ser un objeto { env, key, output? }`);
      checkEnv(s.env, file);
      if (typeof s.key !== 'string' || !s.key.trim()) throw new Error(`${file}: ${s.env}: key vacío`);
      checkOutput(s.output, `${file}: ${s.env}`);
      const path = s.path !== undefined ? checkPath(s.path, `${file}: ${s.env}`) : inherited;
      if (!path) throw new Error(`${file}: ${s.env}: ningún archivo declara vault.path y el secreto no declara path`);
      winners.delete(s.env);
      winners.set(s.env, { path, secret: { env: s.env, key: s.key, ...(s.output ? { output: s.output } : {}) } });
    }
  }
  const groups = new Map<string, HvSecret[]>();
  for (const { path, secret } of winners.values()) groups.set(path, [...(groups.get(path) ?? []), secret]);
  return [...groups].map(([path, secrets]) => ({ path, secrets }));
}

export function table(rows: [string, string][]): string[] {
  const w = Math.max('Path'.length, ...rows.map(([p]) => p.length));
  return [['Path', 'Variables'] as [string, string], ...rows].map(([p, v]) => `  ${p.padEnd(w)}  ${v}`);
}
