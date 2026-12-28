import { parse } from 'yaml';

export interface HvOutput {
  type?: 'text' | 'file';
  filename?: string;
  quoted?: boolean;
  decoding?: 'base64';
}

export interface HvSecret {
  env: string;
  key: string;
  path?: string;
  output?: HvOutput;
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

export interface HvPlan {
  type: string;
  groups: HvGroup[];
}

export const MAX_PATHS = 6;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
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

function checkPath(path: unknown, where: string): string {
  if (typeof path !== 'string' || !path.split('/').every((s) => SEGMENT.test(s) && s !== '..'))
    throw new Error(`${where}: path de Vault inválido: ${String(path)}`);
  return path;
}

export function plan(files: { file: string; config: HvFile }[]): HvPlan {
  let inherited = '';
  let type = '';
  const winners = new Map<string, { path: string; secret: HvSecret }>();
  for (const { file, config } of files) {
    if (config.type) type = config.type;
    if (config.vault?.path !== undefined) inherited = checkPath(config.vault.path, `${file}: vault.path`);
    for (const s of config.secrets ?? []) {
      if (!s || typeof s !== 'object' || typeof s.env !== 'string' || !ENV_NAME.test(s.env))
        throw new Error(`${file}: env inválido: ${String(s?.env)}`);
      if (typeof s.key !== 'string' || !s.key.trim()) throw new Error(`${file}: ${s.env}: key vacío`);
      const path = s.path !== undefined ? checkPath(s.path, `${file}: ${s.env}`) : inherited;
      if (!path) throw new Error(`${file}: ${s.env}: ningún archivo declara vault.path y el secreto no declara path`);
      const secret: HvSecret = { env: s.env, key: s.key, ...(s.output ? { output: s.output } : {}) };
      winners.delete(s.env);
      winners.set(s.env, { path, secret });
    }
  }
  const groups = new Map<string, HvSecret[]>();
  for (const { path, secret } of winners.values()) groups.set(path, [...(groups.get(path) ?? []), secret]);
  const list = [...groups].map(([path, secrets]) => ({ path, secrets }));
  if (list.length > MAX_PATHS)
    throw new Error(
      `Se resolvieron ${list.length} paths de Vault (${[...groups.keys()].join(', ')}); el máximo es ${MAX_PATHS}`,
    );
  return { type, groups: list };
}
