import { isAbsolute, relative, resolve } from 'node:path';

import { parse } from 'yaml';

export interface SecretOutput {
  type?: 'text' | 'file';
  filename?: string;
  quoted?: boolean;
  decoding?: 'base64';
}

export interface SecretEntry {
  env: string;
  key: string;
  prefix?: string;
  keyvault?: { name?: string; names?: Record<string, string> };
  output?: SecretOutput;
}

export interface ResolvedSecret extends SecretEntry {
  vault: string;
  name: string;
}

export interface KvFile {
  apiVersion?: string;
  type?: string;
  keyvault?: { name?: string; names?: Record<string, string>; prefix?: string };
  secrets?: SecretEntry[];
}

export interface KvPlan {
  vaults: string[];
  secrets: ResolvedSecret[];
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const RESERVED_PREFIX = /^(GITHUB_|RUNNER_|ACTIONS_|INPUT_|STATE_|DYLD_)/i;
const RESERVED = new Set([
  'PATH',
  'HOME',
  'SHELL',
  'BASH_ENV',
  'ENV',
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'CI',
]);
const KV_SECRET = /^[0-9A-Za-z-]{1,127}$/;
const KEY = /^[0-9A-Za-z]+(-[0-9A-Za-z]+)*$/;
const KV_NAME = /^[A-Za-z][A-Za-z0-9-]{1,22}[A-Za-z0-9]$/;
const PREFIX = /^[0-9A-Za-z]+(-{1,2}[0-9A-Za-z]+)*$/;
export const SEPARATOR = '--';
export const MAX_VAULTS = 6;

export function secretName(prefix: string, key: string): string {
  return prefix ? `${prefix}${SEPARATOR}${key}` : key;
}

function checkPrefix(prefix: unknown, where: string): string {
  if (prefix === undefined || prefix === '') return '';
  if (typeof prefix !== 'string' || !PREFIX.test(prefix))
    throw new Error(
      `${where}: prefix "${String(prefix)}" inválido (letras, números y guiones; niveles separados por --)`,
    );
  return prefix;
}

export function parseKvFile(text: string, file: string): KvFile {
  const doc = (parse(text) ?? {}) as unknown;
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new Error(`${file}: el YAML debe ser un objeto`);
  const cfg = doc as KvFile;
  if (cfg.apiVersion !== undefined && cfg.apiVersion !== 'platform/v1')
    throw new Error(`${file}: apiVersion ${cfg.apiVersion} no soportada (platform/v1)`);
  if (cfg.secrets !== undefined && !Array.isArray(cfg.secrets)) throw new Error(`${file}: secrets debe ser una lista`);
  return cfg;
}

function checkEntry(s: SecretEntry, file: string): void {
  if (!s || typeof s !== 'object') throw new Error(`${file}: cada secreto debe ser un objeto { env, key, output? }`);
  if (typeof s.env !== 'string' || !ENV_NAME.test(s.env)) throw new Error(`${file}: env inválido: ${String(s.env)}`);
  if (RESERVED_PREFIX.test(s.env) || RESERVED.has(s.env.toUpperCase()))
    throw new Error(`${file}: ${s.env} es un nombre reservado del runner`);
  if (typeof s.key !== 'string' || !KV_SECRET.test(s.key))
    throw new Error(
      `${file}: ${s.env}: key "${String(s.key)}" no es un nombre de secreto de Key Vault (letras, números y guiones)`,
    );
  if (!KEY.test(s.key))
    throw new Error(
      `${file}: ${s.env}: key "${s.key}" no puede empezar ni terminar en guion ni tener -- (separa el prefijo)`,
    );
  const o = s.output;
  if (o === undefined) return;
  if (o.type !== undefined && o.type !== 'text' && o.type !== 'file')
    throw new Error(`${file}: ${s.env}: output.type debe ser text | file`);
  if (o.decoding !== undefined && o.decoding !== 'base64')
    throw new Error(`${file}: ${s.env}: output.decoding solo admite base64`);
  if (o.quoted !== undefined && typeof o.quoted !== 'boolean')
    throw new Error(`${file}: ${s.env}: output.quoted debe ser true|false`);
  if (o.type === 'file' && (typeof o.filename !== 'string' || !o.filename.trim()))
    throw new Error(`${file}: ${s.env}: output.type file requiere filename`);
}

function checkVault(vault: string, where: string): string {
  if (!KV_NAME.test(vault)) throw new Error(`${where}: nombre de Key Vault inválido: ${vault}`);
  return vault;
}

export function plan(files: { file: string; config: KvFile }[], environment: string, fallback = ''): KvPlan {
  let inherited = fallback ? checkVault(fallback, 'key-vault') : '';
  let prefix = '';
  const secrets = new Map<string, ResolvedSecret>();
  for (const { file, config } of files) {
    const own = config.keyvault?.names?.[environment] ?? config.keyvault?.name;
    if (own) inherited = checkVault(own, file);
    if (config.keyvault?.prefix !== undefined) prefix = checkPrefix(config.keyvault.prefix, `${file}: keyvault`);
    for (const s of config.secrets ?? []) {
      checkEntry(s, file);
      const mine = s.keyvault?.names?.[environment] ?? s.keyvault?.name;
      if (s.keyvault !== undefined && !mine)
        throw new Error(`${file}: ${s.env}: keyvault no declara names.${environment} ni name`);
      const vault = mine ? checkVault(mine, `${file}: ${s.env}`) : inherited;
      if (!vault)
        throw new Error(`${file}: ${s.env}: ningún archivo declara keyvault.names.${environment} ni keyvault.name`);
      const p = s.prefix !== undefined ? checkPrefix(s.prefix, `${file}: ${s.env}`) : prefix;
      const full = secretName(p, s.key);
      if (!KV_SECRET.test(full)) throw new Error(`${file}: ${s.env}: ${full} supera 127 caracteres`);
      secrets.delete(s.env);
      secrets.set(s.env, { ...s, name: full, vault });
    }
  }
  const list = [...secrets.values()];
  const vaults = [...new Set(list.map((s) => s.vault))];
  if (vaults.length > MAX_VAULTS)
    throw new Error(`Se resolvieron ${vaults.length} Key Vaults (${vaults.join(', ')}); el máximo es ${MAX_VAULTS}`);
  return { vaults, secrets: list };
}

export function render(raw: string, output: SecretOutput | undefined): string | Buffer {
  const decoded = output?.decoding === 'base64' ? Buffer.from(raw, 'base64') : Buffer.from(raw, 'utf8');
  if (output?.type === 'file') return decoded;
  const text = decoded.toString('utf8');
  return output?.quoted ? JSON.stringify(text) : text;
}

export function safePath(workspace: string, base: string, filename: string): string {
  const root = resolve(workspace);
  const target = resolve(root, base, filename);
  const rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${filename} queda fuera del workspace`);
  return target;
}

export function masks(value: string): string[] {
  const lines = value.split(/\r?\n/).filter((l) => l.trim().length >= 4);
  return [...new Set([value, JSON.stringify(value).slice(1, -1), ...lines])].filter(Boolean);
}

export type AzError = 'secret-missing' | 'vault-missing' | 'forbidden' | 'other';

export function classifyAzError(stderr: string): AzError {
  if (
    /Failed to resolve|Name or service not known|nodename nor servname|NameResolutionError|getaddrinfo|VaultNotFound/i.test(
      stderr,
    )
  )
    return 'vault-missing';
  if (
    /Forbidden|ForbiddenByRbac|AuthorizationFailed|not authorized|does not have secrets get permission|\(403\)/i.test(
      stderr,
    )
  )
    return 'forbidden';
  if (/SecretNotFound|not found/i.test(stderr)) return 'secret-missing';
  return 'other';
}
